import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Button, Callout, EarTag, GridRow, NoMatches, SortHeader, StatTile, TableFilter, useTableView } from "../components/ui";
import { fetchAnimals, type RealAnimal } from "../lib/herd";
import { fetchLactations, openLactation, type RealLactation } from "../lib/lactations";
import {
  enteredEntries,
  fetchMilkProduct,
  fetchProductionRecords,
  milkedAtIso,
  milkingTimeLabel,
  milkingsOnDay,
  nowTimeLocal,
  recordMilkings,
  totalOf,
  unattributedMilk,
  validateMilkings,
  type MilkProduct,
  type MilkingEntry,
  type RealProductionRecord,
} from "../lib/milkings";
import { useWorkspace } from "../lib/workspace";
import "./milkings.css";
import { MilkingHistory } from "../components/herd/MilkingHistory";
import { todayLocal } from "../lib/local-time";

/**
 * Recording a milking, which is where the herd meets the store.
 *
 * One entry per cow for a chosen day. Saving writes a production record
 * each and pools the milk into that day's batch, so the shop has something
 * to sell and the lactation page has something to total.
 */

type Load =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      animals: RealAnimal[];
      lactations: RealLactation[];
      records: RealProductionRecord[];
      product: MilkProduct | null;
    };

type Save = { state: "idle" } | { state: "saving" } | { state: "saved"; note: string } | { state: "error"; message: string };

const todayIso = todayLocal;

const COLS = "60px 1fr 120px 100px";
const COLS_SM = "44px 1fr 96px";

const RECENT = "90px 1fr 110px 86px";

const RECENT_SM = "76px 1fr 74px";

export default function Milkings() {
  const { farmId, business, modules } = useWorkspace();
  const businessId = business?.id ?? null;

  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [date, setDate] = useState(todayIso);
  // The day the date field was last set to "today" by the page itself. A tab
  // left open overnight on a phone otherwise offers yesterday the next
  // morning, and the morning's milk is filed under the day before. On coming
  // back to the page on a new day, a date nobody changed moves on with the
  // calendar; one picked on purpose stays.
  const [pageDay, setPageDay] = useState(todayIso);
  useEffect(() => {
    const catchUp = () => {
      if (document.visibilityState === "hidden") return;
      const now = todayIso();
      if (now === pageDay) return;
      setDate((d) => (d === pageDay ? now : d));
      setPageDay(now);
    };
    document.addEventListener("visibilitychange", catchUp);
    window.addEventListener("focus", catchUp);
    return () => {
      document.removeEventListener("visibilitychange", catchUp);
      window.removeEventListener("focus", catchUp);
    };
  }, [pageDay]);
  // When she was milked. Null means "now", and follows the clock, so a page
  // left open still saves the time it's saved at; picking a time holds it —
  // that's how a milking from last night gets entered this morning.
  const [time, setTime] = useState<string | null>(null);
  const [clock, setClock] = useState(nowTimeLocal);
  useEffect(() => {
    if (time !== null) return;
    const tick = () => setClock(nowTimeLocal());
    const id = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [time]);
  const shownTime = time ?? clock;
  const [entries, setEntries] = useState<Record<string, string>>({});
  const [save, setSave] = useState<Save>({ state: "idle" });

  const refresh = useCallback(async () => {
    if (!farmId || businessId === null) {
      setLoad({ state: "ok", animals: [], lactations: [], records: [], product: null });
      return;
    }
    const [animals, lactations, records, product] = await Promise.all([
      fetchAnimals(farmId),
      fetchLactations(farmId),
      fetchProductionRecords(farmId),
      fetchMilkProduct(businessId),
    ]);
    setLoad({ state: "ok", animals, lactations, records, product });
  }, [farmId, businessId]);

  useEffect(() => {
    let cancelled = false;
    setLoad({ state: "loading" });
    refresh().catch(
      (err) => !cancelled && setLoad({ state: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  const animals = load.state === "ok" ? load.animals : [];
  const lactations = load.state === "ok" ? load.lactations : [];
  const records = load.state === "ok" ? load.records : [];

  // Who to show a box for: cows with an open lactation. A dry cow or a
  // heifer has nothing to give, and a row per animal would make the sheet
  // mostly blanks.
  const milking = animals.filter((a) => openLactation(lactations.filter((l) => l.animal_id === a.id)) !== null);
  // Fallback while no lactations exist at all — otherwise the page is empty
  // and gives no hint why.
  const noLactationsYet = lactations.length === 0;

  const sheet: MilkingEntry[] = milking.map((a) => ({ animalId: a.id, quantity: entries[a.id] ?? "" }));
  const problem = validateMilkings(sheet, todayIso(), date, shownTime, nowTimeLocal());
  const total = totalOf(sheet);

  // Milk already recorded for the chosen day, so a second save is an
  // obvious addition rather than a silent duplicate.
  const alreadyToday = milkingsOnDay(records, date);
  const alreadyTotal = Math.round(alreadyToday.reduce((s, r) => s + Number(r.quantity), 0) * 1000) / 1000;

  const orphans = unattributedMilk(records, lactations);

  // Days in milk on the chosen date, for the sheet's last column.
  const dimOf = (a: RealAnimal) => {
    const open = openLactation(lactations.filter((l) => l.animal_id === a.id));
    if (open === null) return null;
    const dim = Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${open.fresh_date}T00:00:00Z`)) / 86_400_000);
    return dim >= 0 ? dim : null;
  };
  const cowName = (id: string) => {
    const a = animals.find((x) => x.id === id);
    return a?.barn_name ?? (a ? `Tag ${a.ear_tag}` : "Unknown");
  };
  // The sheet: sorting or filtering only changes which boxes are on screen;
  // what's typed in a box that's filtered out is still saved.
  const sheetView = useTableView(milking, [
    { key: "tag", value: (a) => a.ear_tag },
    { key: "name", value: (a) => a.barn_name ?? `Tag ${a.ear_tag}` },
    { key: "qty", value: (a) => (entries[a.id]?.trim() ? Number(entries[a.id]) : null) },
    { key: "dim", value: dimOf },
  ]);
  const orphanView = useTableView(orphans.slice(0, 10), [
    { key: "date", value: (r) => r.produced_date },
    { key: "animal", value: (r) => cowName(r.animal_id) },
    { key: "qty", value: (r) => Number(r.quantity) },
    { key: "batch", value: (r) => r.batch_id },
  ]);

  const milkProduct = load.state === "ok" ? load.product : null;
  // Labels only. Every write path is guarded on milkProduct itself, so this
  // never puts a unit on a record — it just keeps the sheet readable while
  // the product is still loading.
  const unit = milkProduct?.unit ?? "";

  const handleSave = async () => {
    if (!farmId || businessId === null || problem || !milkProduct) return;
    // "Now" is read at the moment of saving, not when the box last showed it.
    const at = time ?? nowTimeLocal();
    const milkedAt = milkedAtIso(date, at);
    if (!milkedAt) return;
    setSave({ state: "saving" });
    try {
      const { batchId, batchQuantity } = await recordMilkings({
        farmId,
        businessId,
        productId: milkProduct.id,
        productName: milkProduct.name,
        unit: milkProduct.unit,
        producedDate: date,
        entries: enteredEntries(sheet),
        milkedAt,
      });
      setEntries({});
      await refresh();
      setSave({
        state: "saved",
        note: `${total} ${milkProduct.name.toLowerCase()} milked ${milkingTimeLabel(milkedAt)} on ${date}, into batch ${batchId}, now ${batchQuantity}.`,
      });
    } catch (err) {
      setSave({ state: "error", message: err instanceof Error ? err.message : String(err) });
    }
  };

  const canSave =
    problem === null &&
    farmId !== null &&
    businessId !== null &&
    milkProduct !== null &&
    save.state !== "saving";

  return (
    <OpsShell searchPlaceholder="A cow, a milking…">
      <PageHeader
        eyebrow={business ? `${business.name} · herd` : "Herd"}
        title="Milkings"
      />

      {load.state === "loading" && (
        <p style={{ fontSize: 14, color: "var(--ink-muted)", padding: "16px 8px" }}>Loading…</p>
      )}
      {load.state === "error" && (
        <p style={{ fontSize: 14, color: "var(--red)", padding: "16px 8px" }}>Couldn't load: {load.message}</p>
      )}

      {load.state === "ok" && (
        <>
          <div className="stat-row">
            <StatTile value={milking.length} label="Cows in milk" />
            <StatTile value={total || "—"} label="Entering now" unit={total ? unit : undefined} />
            <StatTile value={alreadyTotal || "—"} label={`Already on ${date}`} />
            <StatTile value={records.length} label="Milkings on record" />
          </div>

          <div className="milking-controls">
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">Date</div>
              <input
                className="milking-date"
                type="date"
                max={todayIso()}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">Time</div>
              <input
                className="milking-date"
                type="time"
                aria-label="Time"
                value={shownTime}
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
            {time !== null && (
              <button
                type="button"
                className="link-button milking-now"
                onClick={() => {
                  setClock(nowTimeLocal());
                  setTime(null);
                }}
              >
                Now
              </button>
            )}
            {alreadyTotal > 0 && (
              <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>
                {alreadyTotal} {unit} already recorded for this day — saving adds to it.
              </span>
            )}
          </div>

          {milkProduct === null ? (
            <Callout>
              This business has no milk product, so there's nothing to record a milking against. Add one in{" "}
              <Link to="/store/products">Store → Products</Link> — it's matched on its type, falling back to its
              name.
            </Callout>
          ) : noLactationsYet ? (
            <Callout>
              No cow has an open lactation, so there's nobody to record milk against. Record a freshening on a cow's
              record — or from <Link to="/milking?tab=lactations">Lactations</Link> — and she'll appear here.
            </Callout>
          ) : milking.length === 0 ? (
            <Callout>
              Every lactation on record is dried off, so no cow is currently milking.
            </Callout>
          ) : (
            <>
              <TableFilter view={sheetView} label="Filter cows on the sheet" placeholder="Filter cows…" noun="cows" />
              <GridRow cols={COLS} mobileCols={COLS_SM} as="header">
                <SortHeader view={sheetView} col="tag">Tag</SortHeader>
                <SortHeader view={sheetView} col="name">Animal</SortHeader>
                <SortHeader view={sheetView} col="qty" className="text-right">{unit || "qty"}</SortHeader>
                <SortHeader view={sheetView} col="dim" className="text-right hide-sm">DIM</SortHeader>
              </GridRow>

              {sheetView.rows.map((a) => {
                const dim = dimOf(a);
                return (
                  <GridRow key={a.id} cols={COLS} mobileCols={COLS_SM} as="body">
                    <EarTag tag={a.ear_tag} accent="herd" />
                    <span className="serif" style={{ fontSize: 17 }}>
                      {a.barn_name ?? `Tag ${a.ear_tag}`}
                    </span>
                    <input
                      className="milking-qty mono"
                      type="number"
                      min="0"
                      step="0.001"
                      inputMode="decimal"
                      placeholder="—"
                      aria-label={`Quantity from ${a.barn_name ?? a.ear_tag}`}
                      value={entries[a.id] ?? ""}
                      onChange={(ev) => setEntries((s) => ({ ...s, [a.id]: ev.target.value }))}
                    />
                    <span className="mono text-right hide-sm" style={{ color: "var(--ink-muted)" }}>
                      {dim !== null ? dim : "—"}
                    </span>
                  </GridRow>
                );
              })}
              <NoMatches view={sheetView} />

              {/* Under the boxes, where the thumb already is after typing
                  the last amount — not back at the top of the page. */}
              <div className="milking-record">
                <Button variant="filled" disabled={!canSave} onClick={() => void handleSave()}>
                  {save.state === "saving" ? "Saving…" : `Record ${total || ""} ${total ? unit : "milking"}`.trim()}
                </Button>
                {problem && <span className="milking-record__hint">{problem}</span>}
              </div>
              {save.state === "error" && (
                <p role="alert" style={{ fontSize: 13, color: "var(--red)", paddingTop: 8 }}>
                  {save.message}
                </p>
              )}
              {save.state === "saved" && (
                <p role="status" style={{ fontSize: 13, color: "var(--herd-green)", paddingTop: 8 }}>
                  Saved — {save.note}
                </p>
              )}
              <p style={{ fontSize: 13, color: "var(--ink-muted)", paddingTop: 12 }}>
                A blank box means she wasn't milked. Saving pools the milk into that day's batch, which is what the
                store sells.
              </p>
            </>
          )}

          {/* No sheet on screen (nobody in milk), so a correction made in the
              history below still says what it did. */}
          {(milkProduct === null || noLactationsYet || milking.length === 0) && save.state === "saved" && (
            <p role="status" style={{ fontSize: 13, color: "var(--herd-green)", paddingTop: 12 }}>
              Saved — {save.note}
            </p>
          )}

          {milkProduct !== null && (
            <MilkingHistory
              records={records}
              animals={animals}
              lactations={lactations}
              unit={unit}
              currentDate={date}
              onPickDay={setDate}
              onChanged={async (note) => {
                await refresh();
                setSave({ state: "saved", note });
              }}
            />
          )}

          {orphans.length > 0 && (
            <div style={{ paddingTop: 32 }}>
              <div className="serif" style={{ fontSize: 21, marginBottom: 4 }}>
                Milk outside a lactation
              </div>
              <p style={{ fontSize: 13, color: "var(--ink-muted)", marginBottom: 12 }}>
                {orphans.length} record{orphans.length === 1 ? "" : "s"} for a cow with no lactation covering that
                date. The milk still counts for the store; it just isn't part of any lactation's total.
              </p>
              <TableFilter view={orphanView} label="Filter milk outside a lactation" noun="records" />
              <GridRow cols={RECENT} mobileCols={RECENT_SM} as="header">
                <SortHeader view={orphanView} col="date">Date</SortHeader>
                <SortHeader view={orphanView} col="animal">Animal</SortHeader>
                <SortHeader view={orphanView} col="qty" className="text-right">Qty</SortHeader>
                <SortHeader view={orphanView} col="batch" className="text-right hide-sm">Batch</SortHeader>
              </GridRow>
              {orphanView.rows.map((r) => {
                const a = animals.find((x) => x.id === r.animal_id);
                return (
                  <GridRow key={r.id} cols={RECENT} mobileCols={RECENT_SM} as="body">
                    <span className="mono" style={{ fontSize: 13 }}>
                      {r.produced_date}
                    </span>
                    <span>{a?.barn_name ?? (a ? `Tag ${a.ear_tag}` : "Unknown")}</span>
                    <span className="mono text-right">{r.quantity}</span>
                    <span className="mono text-right hide-sm" style={{ color: "var(--ink-muted)" }}>
                      {r.batch_id ?? "—"}
                    </span>
                  </GridRow>
                );
              })}
              <NoMatches view={orphanView} />
            </div>
          )}

          {modules.includes("store") && (
            <p style={{ fontSize: 13, color: "var(--ink-muted)", paddingTop: 24 }}>
              Milk recorded here appears in <Link to="/store/products">Store → Products</Link>, and counts toward each
              cow's lactation on <Link to="/milking?tab=lactations">Lactations</Link>.
            </p>
          )}
        </>
      )}
    </OpsShell>
  );
}
