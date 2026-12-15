import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Callout } from "../ui";
import type { ProductWithInventory } from "../../lib/store-data";
import {
  WEEKDAYS,
  cancelSchedule,
  createSchedule,
  fetchSchedules,
  isActive,
  nextPickup,
  setOwnJars as saveOwnJars,
  untilLabel,
  updateSchedule,
  validateSchedule,
  type Schedule,
  type Weekday,
} from "../../lib/schedules";
import { todayLocal } from "../../lib/local-time";

/**
 * One customer's weekly pickups, on their own page, and the way to set one
 * up for them.
 *
 * Standing orders were only creatable from the Schedules page, which isn't on
 * the menu, so from a customer's page there was no way to say "she takes two
 * gallons every Saturday". The rules are the ones that page uses
 * (validateSchedule, createSchedule); the customer is the one whose page this
 * is.
 */

const prettyDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export function CustomerWeeklyPickups({
  businessId,
  customerId,
  name,
  products,
  onSaved,
}: {
  businessId: number;
  customerId: string;
  /** Their name, for the confirmation. */
  name: string;
  products: ProductWithInventory[];
  onSaved: (note: string) => void;
}) {
  const [schedules, setSchedules] = useState<Schedule[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState<number | null>(null);
  // A weekly order opened to check or change it, in its own row.
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState({ day: "", quantity: "", note: "", ownJars: false });

  // Milk first: it's what a standing order is almost always for.
  const defaultProduct = () => String((products.find((p) => /\bmilk\b/i.test(p.name)) ?? products[0])?.id ?? "");
  const [productId, setProductId] = useState(defaultProduct);
  const [day, setDay] = useState("");
  const [quantity, setQuantity] = useState("");
  const [startDate, setStartDate] = useState("");
  const [ownJars, setOwnJars] = useState(false);

  const load = useCallback(async () => {
    const all = await fetchSchedules(businessId);
    setSchedules(all.filter((s) => s.customer_id === customerId && isActive(s)));
  }, [businessId, customerId]);

  useEffect(() => {
    load().catch((err) => setLoadError(err instanceof Error ? err.message : String(err)));
  }, [load]);

  // The product list arrives after the first render; pick milk once it does.
  useEffect(() => {
    if (productId === "" && products.length > 0) setProductId(defaultProduct());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  const today = todayLocal();
  const product = products.find((p) => String(p.id) === productId);
  const inJars = (product?.jars_per_unit ?? null) !== null;
  const problem = validateSchedule({ productId, customerId, quantity, day, startDate, todayIso: today });
  const productLabel = (pid: number) => {
    const p = products.find((x) => x.id === pid);
    return p ? `${p.unit} ${p.name.toLowerCase()}` : `of product ${pid}`;
  };

  const reset = () => {
    setAdding(false);
    setDay("");
    setQuantity("");
    setStartDate("");
    setOwnJars(false);
    setError(null);
  };

  const handleCreate = async () => {
    if (problem) return;
    setBusy(true);
    setError(null);
    try {
      const created = await createSchedule({
        businessId,
        customerId,
        productId: Number(productId),
        quantity: Number(quantity),
        day: day as Weekday,
        startDate: startDate || null,
        ownJars: inJars && ownJars,
      });
      await load();
      reset();
      const first = nextPickup(created, today);
      onSaved(
        `${name} picks up ${created.quantity} ${productLabel(created.product_id)} every ${created.day}` +
          (first ? `, starting ${prettyDate(first)}.` : "."),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleEdit = async (s: Schedule) => {
    setBusy(true);
    setError(null);
    try {
      const quantity = Number(edit.quantity);
      if (quantity !== Number(s.quantity) || edit.day !== s.day || edit.note.trim() !== s.note) {
        await updateSchedule(s.id, { quantity, day: edit.day as Weekday, note: edit.note });
      }
      const jarsHere = (products.find((p) => p.id === s.product_id)?.jars_per_unit ?? null) !== null;
      if (jarsHere && edit.ownJars !== s.own_jars) await saveOwnJars(s.id, edit.ownJars);
      await load();
      setOpen(null);
      onSaved(
        `Saved ${name}'s weekly pickup: ${quantity} ${productLabel(s.product_id)} every ${edit.day}` +
          (jarsHere ? (edit.ownJars ? ", their own jars." : ", your jars.") : "."),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async (s: Schedule) => {
    setBusy(true);
    setError(null);
    try {
      await cancelSchedule(s.id);
      await load();
      setConfirmStop(null);
      onSaved(`Stopped ${name}'s ${s.day} pickup. Pickups already made stay on record.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="customer-weekly" aria-label="Weekly pickups">
      <div className="customer-weekly__head">
        <span className="serif" style={{ fontSize: 21 }}>
          Weekly pickup
        </span>
        {!adding && (
          <Button size="sm" disabled={products.length === 0} onClick={() => setAdding(true)}>
            Set up a weekly pickup
          </Button>
        )}
      </div>

      {loadError && <p className="customer-weekly__error">Couldn't load their weekly pickups: {loadError}</p>}

      {schedules !== null && schedules.length === 0 && !adding && (
        <p className="customer-weekly__note">
          None. A weekly pickup holds their milk each week, so it isn't sold to someone else.
        </p>
      )}

      {schedules !== null &&
        schedules.map((s) => {
          const next = nextPickup(s, today);
          const isOpen = open === s.id;
          const jarsHere = (products.find((p) => p.id === s.product_id)?.jars_per_unit ?? null) !== null;
          const editProblem = isOpen
            ? validateSchedule({
                productId: String(s.product_id),
                customerId,
                quantity: edit.quantity,
                day: edit.day,
                startDate: "",
                todayIso: today,
              })
            : null;
          const picked = [...s.fulfilled_dates].sort().reverse();
          const skipped = [...s.skipped_dates].sort().reverse();
          return (
            <div className={`customer-weekly__row ${isOpen ? "customer-weekly__row--open" : ""}`} key={s.id}>
              <div className="customer-weekly__main">
                {isOpen ? (
                  <>
                    <div className="customer-weekly__fields">
                      <span>Every</span>
                      <select
                        className="order-select"
                        aria-label="Day"
                        value={edit.day}
                        onChange={(e) => setEdit((x) => ({ ...x, day: e.target.value }))}
                      >
                        {WEEKDAYS.map((d) => (
                          <option key={d} value={d}>
                            {d}
                          </option>
                        ))}
                      </select>
                      <span>·</span>
                      <input
                        className="order-select mono"
                        aria-label="How much"
                        type="number"
                        min="0"
                        step="0.5"
                        inputMode="decimal"
                        value={edit.quantity}
                        onChange={(e) => setEdit((x) => ({ ...x, quantity: e.target.value }))}
                      />
                      <span>{productLabel(s.product_id)}</span>
                    </div>
                    {jarsHere && (
                      <label className="customer-weekly__check">
                        <input
                          type="checkbox"
                          checked={edit.ownJars}
                          onChange={(e) => setEdit((x) => ({ ...x, ownJars: e.target.checked }))}
                        />
                        They bring their own jars
                      </label>
                    )}
                    <input
                      className="order-select"
                      aria-label="Note"
                      placeholder="Note"
                      value={edit.note}
                      onChange={(e) => setEdit((x) => ({ ...x, note: e.target.value }))}
                    />
                    <div className="customer-weekly__note">
                      {next ? `Next ${prettyDate(next)}, ${untilLabel(next, today)}.` : "No next pickup."}{" "}
                      {picked.length
                        ? `Picked up: ${picked.slice(0, 6).map(prettyDate).join(", ")}${picked.length > 6 ? ` and ${picked.length - 6} more` : ""}.`
                        : "No pickups yet."}
                      {skipped.length ? ` Skipped: ${skipped.slice(0, 4).map(prettyDate).join(", ")}.` : ""}
                      {s.start_date ? ` Started ${prettyDate(s.start_date)}.` : ""}
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    className="customer-weekly__open"
                    aria-expanded={false}
                    onClick={() => {
                      setOpen(s.id);
                      setConfirmStop(null);
                      setError(null);
                      setEdit({ day: s.day, quantity: String(s.quantity), note: s.note, ownJars: s.own_jars });
                    }}
                  >
                    <span style={{ fontSize: 15 }}>
                      Every {s.day} · {s.quantity} {productLabel(s.product_id)}
                    </span>
                    <span className="customer-weekly__note">
                      {next ? `Next ${prettyDate(next)}, ${untilLabel(next, today)}` : "No next pickup"}
                      {jarsHere ? (s.own_jars ? " · their own jars" : " · your jars") : ""}
                      {s.note ? ` · ${s.note}` : ""}
                    </span>
                  </button>
                )}
              </div>
              {isOpen ? (
                <span className="customer-weekly__actions">
                  <Button
                    size="sm"
                    variant="filled"
                    disabled={busy || editProblem !== null}
                    onClick={() => void handleEdit(s)}
                  >
                    {busy ? "Saving…" : "Save"}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={() => setOpen(null)}>
                    Cancel
                  </Button>
                  {editProblem && <span className="customer-weekly__note">{editProblem}</span>}
                </span>
              ) : confirmStop === s.id ? (
                <span className="customer-weekly__actions">
                  <Button size="sm" variant="filled" disabled={busy} onClick={() => void handleStop(s)}>
                    {busy ? "Stopping…" : "Yes, stop it"}
                  </Button>
                  <Button size="sm" onClick={() => setConfirmStop(null)}>
                    Keep it
                  </Button>
                </span>
              ) : (
                <Button size="sm" disabled={busy} onClick={() => setConfirmStop(s.id)}>
                  Stop
                </Button>
              )}
            </div>
          );
        })}

      {products.length === 0 && (
        <Callout>Add a product in <Link to="/store/products">Products</Link> before setting up a weekly pickup.</Callout>
      )}

      {adding && (
        <div className="order-form">
          <div className="eyebrow" style={{ marginBottom: 8 }}>
            New weekly pickup for {name}
          </div>
          <div className="order-form__fields">
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">Product</div>
              <select className="order-select" value={productId} onChange={(e) => setProductId(e.target.value)}>
                {products.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">Every</div>
              <select className="order-select" value={day} onChange={(e) => setDay(e.target.value)}>
                <option value="">Pick a day…</option>
                {WEEKDAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">How much{product ? ` (${product.unit})` : ""}</div>
              <input
                className="order-select"
                type="number"
                min="0"
                step="0.5"
                inputMode="decimal"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            <label style={{ fontSize: 13 }}>
              <div className="eyebrow">Starting (optional)</div>
              <input
                className="order-select"
                type="date"
                min={today}
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </label>
          </div>
          {inJars && (
            <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, marginTop: 12 }}>
              <input type="checkbox" checked={ownJars} onChange={(e) => setOwnJars(e.target.checked)} />
              They bring their own jars
            </label>
          )}
          <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
            <Button variant="filled" size="sm" disabled={busy || problem !== null} onClick={() => void handleCreate()}>
              {busy ? "Saving…" : "Save weekly pickup"}
            </Button>
            <Button size="sm" onClick={reset}>
              Cancel
            </Button>
            {problem && <span style={{ fontSize: 13, color: "var(--ink-muted)" }}>{problem}</span>}
          </div>
        </div>
      )}

      {error && <p className="customer-weekly__error">{error}</p>}

      <p className="customer-weekly__note" style={{ marginTop: 10 }}>
        Each week's pickup is handed over on <Link to="/store/schedules">Weekly pickups</Link>, where you can also
        skip a week.
      </p>
    </section>
  );
}
