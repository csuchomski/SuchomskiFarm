import { useMemo, useState } from "react";
import { Button, GridRow, SortHeader, TableFilter, useTableView } from "../ui";
import { sortRows, type TableColumn } from "../../lib/table-view";
import type { RealAnimal } from "../../lib/herd";
import type { RealLactation } from "../../lib/lactations";
import {
  HISTORY_RANGES,
  editMilking,
  milkedAtIso,
  milkingHistory,
  milkingTimeLabel,
  nowTimeLocal,
  removeMilking,
  validateMilkingEdit,
  type HistoryRange,
  type RealProductionRecord,
} from "../../lib/milkings";
import { todayLocal, toLocalInput } from "../../lib/local-time";
import "../../routes/store-orders.css";

/**
 * Milkings already recorded, to check against while catching up and to put
 * right when one went in wrong.
 *
 * A range (a week up to all time), narrowed to one cow or one lactation if
 * asked, grouped by day, newest first. Each milking opens in place for
 * correction — cow, amount, day, time, note — or to be taken back; the
 * database moves the milk in stock to match (herd.edit_milking, 086).
 * Which lactation a milking counts toward isn't set here: it follows from
 * the cow and the day.
 */

// Time · cow · amount · note · actions. The same tracks in both modes, so a
// value and the field that edits it sit in the same place. On a phone the
// note column folds under the cow.
/** A day's header counts its milkings only past this many. */
const MANY_MILKINGS = 5;

const COLS = "112px minmax(110px, 1fr) 84px minmax(120px, 1.3fr) 156px";
const COLS_SM = "70px minmax(0, 1fr) 68px 36px";

const cowName = (a: RealAnimal | undefined) => (a ? (a.barn_name?.trim() || `Tag ${a.ear_tag}`) : "Unknown");

function dayLabel(iso: string, today: string): string {
  const d = new Date(`${iso}T12:00:00`);
  const sameYear = iso.slice(0, 4) === today.slice(0, 4);
  const label = d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  if (iso === today) return `Today · ${label}`;
  if (iso === yesterday) return `Yesterday · ${label}`;
  return label;
}

const shortDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

interface Draft {
  animalId: string;
  quantity: string;
  date: string;
  time: string;
  note: string;
}

export function MilkingHistory({
  records,
  animals,
  lactations,
  unit,
  currentDate,
  onPickDay,
  onChanged,
}: {
  records: RealProductionRecord[];
  animals: RealAnimal[];
  lactations: RealLactation[];
  unit: string;
  /** The day the entry sheet above is set to, marked in the list. */
  currentDate: string;
  onPickDay: (date: string) => void;
  /** After a correction or removal: reload, and say what happened. */
  onChanged: (note: string) => Promise<void> | void;
}) {
  const [range, setRange] = useState<HistoryRange>("7d");
  const [animalId, setAnimalId] = useState("");
  const [lactationId, setLactationId] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ animalId: "", quantity: "", date: "", time: "", note: "" });
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const today = todayLocal();
  const byId = useMemo(() => new Map(animals.map((a) => [a.id, a])), [animals]);

  // The cows worth offering: any with milk on record or a lactation.
  const cows = useMemo(() => {
    const ids = new Set([...records.map((r) => r.animal_id), ...lactations.map((l) => l.animal_id)]);
    return animals.filter((a) => ids.has(a.id)).sort((a, b) => cowName(a).localeCompare(cowName(b)));
  }, [animals, records, lactations]);

  const lactationChoices = useMemo(
    () =>
      lactations
        .filter((l) => !animalId || l.animal_id === animalId)
        .sort((a, b) => (a.fresh_date < b.fresh_date ? 1 : -1)),
    [lactations, animalId],
  );
  const lactation = lactations.find((l) => l.id === lactationId) ?? null;

  // Filtering by words (a cow, a note) happens before the range and the
  // grouping, so the summary counts what's shown. Sorting orders the
  // milkings inside each day; the days stay newest first.
  const columns: TableColumn<RealProductionRecord>[] = [
    { key: "time", value: (r) => r.milked_at ?? null, text: (r) => milkingTimeLabel(r.milked_at) ?? "no time" },
    { key: "cow", value: (r) => cowName(byId.get(r.animal_id)) },
    { key: "qty", value: (r) => Number(r.quantity) },
    { key: "note", value: (r) => r.note ?? "" },
  ];
  const view = useTableView(records, columns, { minRowsForFilter: 1 });
  const filtering = view.query.trim() !== "";
  const grouped = milkingHistory({ records: view.rows, todayIso: today, range, animalId: animalId || null, lactation });
  const history = {
    ...grouped,
    days: grouped.days
      // A day with nothing matching isn't a day with nothing recorded.
      .filter((d) => !filtering || d.records.length > 0)
      .map((d) => ({ ...d, records: view.sort ? sortRows(d.records, columns, view.sort) : d.records })),
  };

  const lactationLabel = (l: RealLactation) =>
    `${animalId ? "" : `${cowName(byId.get(l.animal_id))} · `}lactation ${l.lactation_number} · ${shortDate(l.fresh_date)}` +
    (l.dry_off_date ? ` to ${shortDate(l.dry_off_date)}` : " to now");

  const open = (r: RealProductionRecord) => {
    setEditing(r.id);
    setConfirmRemove(false);
    setError(null);
    setDraft({
      animalId: r.animal_id,
      quantity: String(r.quantity),
      date: r.produced_date,
      time: r.milked_at ? toLocalInput(r.milked_at).slice(11, 16) : "",
      note: r.note ?? "",
    });
  };
  const close = () => {
    setEditing(null);
    setConfirmRemove(false);
    setError(null);
  };

  const problem = editing
    ? validateMilkingEdit({ ...draft, todayIso: today, nowTime: nowTimeLocal() })
    : null;

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      const note = await fn();
      close();
      await onChanged(note);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (r: RealProductionRecord) =>
    run(async () => {
      const milkedAt = draft.time ? milkedAtIso(draft.date, draft.time) : null;
      await editMilking({
        id: r.id,
        animalId: draft.animalId,
        quantity: Number(draft.quantity),
        producedDate: draft.date,
        milkedAt,
        note: draft.note,
      });
      return `Corrected ${cowName(byId.get(draft.animalId))}'s milking: ${Number(draft.quantity)} ${unit} on ${draft.date}${
        milkedAt ? ` at ${milkingTimeLabel(milkedAt)}` : ""
      }.`;
    });

  const remove = (r: RealProductionRecord) =>
    run(async () => {
      await removeMilking(r.id);
      return `Removed ${cowName(byId.get(r.animal_id))}'s ${r.quantity} ${unit} from ${r.produced_date}, and took it out of stock.`;
    });

  return (
    <section className="milking-recent" aria-label="Milking history">
      <div className="serif" style={{ fontSize: 21, marginBottom: 4 }}>
        Milking history
      </div>
      <p style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 12 }}>
        What's already recorded, newest first. Tap a day to enter for it; tap Edit to correct a milking. Entries from
        before times were kept show no time.
      </p>

      <div className="milking-filters">
        <div className="milking-ranges" role="group" aria-label="How far back">
          {HISTORY_RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              className={`milking-range ${range === r.key ? "milking-range--on" : ""}`}
              aria-pressed={range === r.key}
              onClick={() => setRange(r.key)}
            >
              {r.label}
            </button>
          ))}
        </div>
        <label className="milking-filter">
          <span className="eyebrow">Cow</span>
          <select
            className="order-select"
            value={animalId}
            onChange={(e) => {
              setAnimalId(e.target.value);
              // A lactation belongs to one cow; another cow clears it.
              if (lactation && lactation.animal_id !== e.target.value) setLactationId("");
            }}
          >
            <option value="">All cows</option>
            {cows.map((a) => (
              <option key={a.id} value={a.id}>
                {cowName(a)}
              </option>
            ))}
          </select>
        </label>
        <label className="milking-filter">
          <span className="eyebrow">Lactation</span>
          <select
            className="order-select"
            value={lactationId}
            onChange={(e) => {
              setLactationId(e.target.value);
              const l = lactations.find((x) => x.id === e.target.value);
              if (l) setAnimalId(l.animal_id);
            }}
          >
            <option value="">All lactations</option>
            {lactationChoices.map((l) => (
              <option key={l.id} value={l.id}>
                {lactationLabel(l)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <TableFilter view={view} label="Filter milkings" placeholder="Filter by cow or note…" noun="milkings" />

      <p className="milking-summary mono">
        {history.milkings === 0
          ? filtering
            ? `No milkings in this range match “${view.query.trim()}”.`
            : "No milkings in this range."
          : `${history.total} ${unit} · ${history.milkings} milking${history.milkings === 1 ? "" : "s"} over ${
              history.daysMilked
            } day${history.daysMilked === 1 ? "" : "s"} · ${history.perDay} ${unit} a day`}
      </p>

      {history.days.length > 0 && (
        <GridRow cols={COLS} mobileCols={COLS_SM} as="header">
          <SortHeader view={view} col="time">Time</SortHeader>
          <SortHeader view={view} col="cow">Cow</SortHeader>
          <SortHeader view={view} col="qty" className="text-right">{unit || "Amount"}</SortHeader>
          <SortHeader view={view} col="note" className="hide-sm">Note</SortHeader>
          <span />
        </GridRow>
      )}

      {history.days.map((d) => (
        <div className="milking-day" key={d.date}>
          <button
            type="button"
            className={`milking-day__head ${d.date === currentDate ? "milking-day__head--current" : ""}`}
            aria-pressed={d.date === currentDate}
            onClick={() => onPickDay(d.date)}
          >
            <span>{dayLabel(d.date, today)}</span>
            <span className="mono" style={{ color: d.records.length ? undefined : "var(--ochre)" }}>
              {/* How many is only worth saying once there are more than a
                  couple of cows' worth: the rows underneath show it. */}
              {d.records.length === 0
                ? "nothing recorded"
                : d.records.length > MANY_MILKINGS
                  ? `${d.total} ${unit} · ${d.records.length} milkings`
                  : `${d.total} ${unit}`}
            </span>
          </button>
          {d.records.map((r) => {
            const at = milkingTimeLabel(r.milked_at);
            const name = cowName(byId.get(r.animal_id));
            const isEditing = editing === r.id;
            const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
              setDraft((x) => ({ ...x, [k]: e.target.value }));
            const noteField = (className: string) => (
              <input
                className={`milking-cell-input ${className}`}
                aria-label="Note"
                placeholder="Note"
                value={draft.note}
                onChange={set("note")}
              />
            );
            return (
              <div key={r.id} className={isEditing ? "milking-row milking-row--editing" : "milking-row"}>
                <GridRow cols={COLS} mobileCols={COLS_SM} as="body">
                  {/* time (and, editing, the day it's filed under) */}
                  {isEditing ? (
                    <span className="milking-cell-stack">
                      <input
                        className="milking-cell-input mono"
                        type="time"
                        aria-label="Time"
                        value={draft.time}
                        onChange={set("time")}
                      />
                      <input
                        className="milking-cell-input mono"
                        type="date"
                        aria-label="Day"
                        max={today}
                        value={draft.date}
                        onChange={set("date")}
                      />
                    </span>
                  ) : (
                    <span className="mono" style={{ fontSize: 13, color: at ? undefined : "var(--ink-faint)" }}>
                      {at ?? "no time"}
                    </span>
                  )}

                  {/* cow, with the note under it on a phone */}
                  {isEditing ? (
                    <span className="milking-cell-stack">
                      <select className="milking-cell-input" aria-label="Cow" value={draft.animalId} onChange={set("animalId")}>
                        {cows.map((a) => (
                          <option key={a.id} value={a.id}>
                            {cowName(a)}
                          </option>
                        ))}
                      </select>
                      {noteField("show-sm")}
                    </span>
                  ) : (
                    <span style={{ minWidth: 0 }}>
                      {name}
                      {r.note && <span className="milking-row__note show-sm">{r.note}</span>}
                    </span>
                  )}

                  {/* amount */}
                  {isEditing ? (
                    <input
                      className="milking-cell-input mono text-right"
                      type="number"
                      min="0"
                      step="0.05"
                      inputMode="decimal"
                      aria-label={`Amount (${unit})`}
                      value={draft.quantity}
                      onChange={set("quantity")}
                    />
                  ) : (
                    // The unit is in the column heading.
                    <span className="mono text-right">{r.quantity}</span>
                  )}

                  {/* note */}
                  {isEditing ? (
                    noteField("hide-sm")
                  ) : (
                    <span className="hide-sm milking-row__note">{r.note}</span>
                  )}

                  {/* actions */}
                  {isEditing ? (
                    <span className="milking-cell-actions">
                      {confirmRemove ? (
                        <>
                          <Button variant="filled" size="sm" disabled={busy} onClick={() => void remove(r)}>
                            {busy ? "Removing…" : "Yes, remove"}
                          </Button>
                          <Button size="sm" disabled={busy} onClick={() => setConfirmRemove(false)}>
                            Keep it
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button variant="filled" size="sm" disabled={busy || problem !== null} onClick={() => void save(r)}>
                            {busy ? "Saving…" : "Save"}
                          </Button>
                          <Button size="sm" disabled={busy} onClick={close}>
                            Cancel
                          </Button>
                          <button
                            type="button"
                            className="link-button milking-cell-remove"
                            disabled={busy}
                            onClick={() => setConfirmRemove(true)}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </span>
                  ) : (
                    <span className="text-right">
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Edit ${name}'s ${r.quantity} ${unit} on ${r.produced_date}${at ? ` at ${at}` : ""}`}
                        onClick={() => open(r)}
                      >
                        Edit
                      </button>
                    </span>
                  )}
                </GridRow>
                {isEditing && (confirmRemove || problem || error) && (
                  <p className={error ? "milking-row__error" : "milking-row__hint"}>
                    {error ?? (confirmRemove ? "Take this milking off, and its milk out of stock?" : problem)}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}
