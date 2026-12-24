import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import {
  Button,
  Callout,
  EarTag,
  GridRow,
  NoMatches,
  SaveToast,
  SortHeader,
  StatTile,
  TableFilter,
  useTableView,
} from "../components/ui";
import { ProductIcon } from "../components/store/ProductIcon";
import { ProductForm } from "../components/store/ProductForm";
import {
  addInventoryBatch,
  discardInventory,
  DISCARD_REASONS,
  draftOf,
  editInventoryBatch,
  fetchStoreData,
  money,
  priceWords,
  shortUnit,
  updateProduct,
  validateDiscard,
  validateProduct,
  withWeeklyHold,
  worth,
  type DiscardReason,
  type ProductDraft,
  type RealBatch,
  type StoreData,
} from "../lib/store-data";
import { customerName, fetchCustomers, fetchOrders, type Customer, type RealOrder } from "../lib/orders";
import { fetchSchedules, heldForPickups, type Schedule } from "../lib/schedules";
import { weeklyCommitment } from "../lib/forecast";
import { fetchAnimals, type RealAnimal } from "../lib/herd";
import { fetchLactations, openLactation, type RealLactation } from "../lib/lactations";
import {
  enteredEntries,
  fetchMilkProduct,
  recordMilkings,
  totalOf,
  validateMilkings,
  type MilkingEntry,
} from "../lib/milkings";
import { dayLabel } from "../lib/order-detail";
import { todayLocal } from "../lib/local-time";
import { useWorkspace } from "../lib/workspace";
import "./store-products.css";

/**
 * One product: what's in stock and what it's worth, its settings, each batch
 * on hand (when it came in, where from) with a way to add, correct or take
 * out stock, and everything sold or taken out of it.
 */

type Fetch =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      data: StoreData;
      animals: RealAnimal[];
      lactations: RealLactation[];
      milkProductId: number | null;
      schedules: Schedule[];
      orders: RealOrder[];
      customers: Customer[];
    };

/** A batch row opened: being corrected, or some of it taken out. */
type Open =
  | { kind: "edit"; batchId: number; date: string; quantity: string }
  | { kind: "takeOut"; batchId: number; quantity: string; reason: string }
  | null;

const round3 = (n: number) => Math.round(n * 1000) / 1000;
/** "Sun, Dec 21" for an instant, on the farm's clock. */
const whenLabel = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

export default function StoreProduct() {
  const { id = "" } = useParams();
  const productId = Number(id);
  const { business, farmId } = useWorkspace();
  const businessId = business?.id ?? null;

  const [result, setResult] = useState<Fetch>({ state: "loading" });
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  // A failure, said where it happened: under Details, the add form, or the open row.
  const [error, setError] = useState<{ where: "details" | "add" | "row"; message: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // Adding stock.
  const [adding, setAdding] = useState(false);
  const [addDate, setAddDate] = useState(todayLocal);
  const [addQty, setAddQty] = useState("");
  const [perAnimal, setPerAnimal] = useState<Record<string, string>>({});
  const [showPerAnimal, setShowPerAnimal] = useState(false);

  const [open, setOpen] = useState<Open>(null);
  const errorAt = (where: "details" | "add" | "row") => (error?.where === where ? error.message : null);

  const load = useCallback(async () => {
    if (businessId === null) return;
    const [data, animals, lactations, milkProduct, schedules, orders, customers] = await Promise.all([
      fetchStoreData({ businessId, farmId }),
      farmId ? fetchAnimals(farmId) : Promise.resolve([] as RealAnimal[]),
      farmId ? fetchLactations(farmId) : Promise.resolve([] as RealLactation[]),
      fetchMilkProduct(businessId),
      fetchSchedules(businessId),
      fetchOrders(businessId),
      fetchCustomers(businessId),
    ]);
    setResult({
      state: "ok",
      data,
      animals,
      lactations,
      milkProductId: milkProduct?.id ?? null,
      schedules,
      orders,
      customers,
    });
    return data;
  }, [businessId, farmId]);

  useEffect(() => {
    let cancelled = false;
    setResult({ state: "loading" });
    load()
      .then((data) => {
        const p = data?.products.find((x) => x.id === productId);
        if (!cancelled) setDraft(p ? draftOf(p) : null);
      })
      .catch(
        (err) => !cancelled && setResult({ state: "error", message: err instanceof Error ? err.message : String(err) }),
      );
    return () => {
      cancelled = true;
    };
  }, [load, productId]);

  const ok = result.state === "ok" ? result : null;
  const product = ok?.data.products.find((p) => p.id === productId) ?? null;
  const animals = ok?.animals ?? EMPTY_ANIMALS;
  const animalsById = useMemo(() => new Map(animals.map((a) => [a.id, a])), [animals]);
  const unit = product ? shortUnit(product.unit) : "";

  // ── where each batch came from ──
  const production = useMemo(
    () => (ok ? ok.data.production.filter((r) => r.product_id === productId) : []),
    [ok, productId],
  );
  const cowName = (animalId: string) => {
    const a = animalsById.get(animalId);
    return a ? (a.barn_name ?? `Tag ${a.ear_tag}`) : "Unknown cow";
  };
  /** Names of the cows a batch was milked from, or the one it was entered against. */
  const fromOf = (b: RealBatch): string => {
    const cows = [...new Set(production.filter((r) => r.batch_id === b.id).map((r) => r.animal_id))];
    if (cows.length > 0) return cows.map(cowName).join(", ");
    if (b.herd_animal_id) return cowName(b.herd_animal_id);
    return "—";
  };
  const fromMilkings = (b: RealBatch) => production.some((r) => r.batch_id === b.id);

  const batches = product?.batches ?? EMPTY_BATCHES;
  // Weekly pickups coming up count as reserved, though no batch is marked for them.
  const position = product && ok ? withWeeklyHold(product, heldForPickups(ok.schedules, product.id, todayLocal())) : null;
  const reservedOf = (b: RealBatch) => round3(Number(b.reserved) + (position?.heldByBatch.get(b.id) ?? 0));
  const batchView = useTableView(batches, [
    { key: "date", value: (b) => b.produced_date },
    { key: "from", value: (b) => fromOf(b) },
    { key: "qty", value: (b) => Number(b.quantity) },
    { key: "reserved", value: (b) => reservedOf(b) },
    { key: "available", value: (b) => Number(b.quantity) - reservedOf(b) },
    { key: "value", value: (b) => worth(Number(b.quantity), product?.price) },
  ]);

  // ── what's been sold ──
  const customerById = useMemo(() => new Map((ok?.customers ?? []).map((c) => [c.id, c])), [ok]);
  const sales = useMemo(
    () => (ok ? ok.orders.filter((o) => o.product_id === productId && o.status === "completed") : EMPTY_ORDERS),
    [ok, productId],
  );
  const salesView = useTableView(sales, [
    { key: "date", value: (o) => o.picked_up_date },
    { key: "customer", value: (o) => customerName(customerById.get(o.customer_id)) },
    { key: "qty", value: (o) => Number(o.quantity) },
    { key: "price", value: (o) => (o.unit_price === null ? null : Number(o.unit_price)) },
    { key: "total", value: (o) => (o.total_cost === null ? null : Number(o.total_cost)) },
    { key: "paid", value: (o) => o.payment_method ?? "" },
  ]);
  const soldQty = round3(sales.reduce((s, o) => s + Number(o.quantity), 0));
  const soldTotal = Math.round(sales.reduce((s, o) => s + Number(o.total_cost ?? 0), 0) * 100) / 100;

  // ── what's been taken out ──
  const takenOut = useMemo(
    () => (ok ? ok.data.discards.filter((d) => d.product_id === productId) : []),
    [ok, productId],
  );
  const takenView = useTableView(takenOut, [
    { key: "date", value: (d) => d.created_at ?? d.batch_produced_date },
    { key: "from", value: (d) => d.batch_produced_date },
    { key: "reason", value: (d) => d.reason },
    { key: "qty", value: (d) => Number(d.quantity) },
  ]);
  const takenQty = round3(takenOut.reduce((s, d) => s + Number(d.quantity), 0));

  // ── adding milk, cow by cow ──
  const isMilk = product !== null && ok?.milkProductId === product.id;
  const lactatingCows = isMilk
    ? animals.filter((a) => openLactation((ok?.lactations ?? []).filter((l) => l.animal_id === a.id)) !== null)
    : [];
  const sheet: MilkingEntry[] = lactatingCows.map((a) => ({ animalId: a.id, quantity: perAnimal[a.id] ?? "" }));
  const perAnimalTotal = totalOf(sheet);
  const usingPerAnimal = showPerAnimal && enteredEntries(sheet).length > 0;
  // With one cow milking it can only be hers; with several, nobody can say.
  const onlyCow = isMilk && lactatingCows.length === 1 ? lactatingCows[0] : null;
  const creditOnlyCow = onlyCow !== null && !usingPerAnimal;
  const uncredited = isMilk && lactatingCows.length > 1 && !usingPerAnimal;
  const addTotal = usingPerAnimal ? perAnimalTotal : Number(addQty);
  const perAnimalProblem = usingPerAnimal ? validateMilkings(sheet, todayLocal(), addDate) : null;
  const canAdd =
    product !== null &&
    addDate !== "" &&
    addDate <= todayLocal() &&
    perAnimalProblem === null &&
    (usingPerAnimal ? perAnimalTotal > 0 : addQty.trim() !== "" && Number.isFinite(addTotal) && addTotal > 0);

  const run = async (where: "details" | "add" | "row", work: () => Promise<void>, said: string, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      await load();
      after?.();
      setNote(said);
    } catch (err) {
      setError({ where, message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = () => {
    if (!product || !canAdd || businessId === null) return;
    void run(
      "add",
      async () => {
        const entries = usingPerAnimal
          ? enteredEntries(sheet)
          : creditOnlyCow && onlyCow
            ? [{ animalId: onlyCow.id, quantity: addTotal }]
            : null;
        if (entries && farmId) {
          // The Milking page's own path, so milk added here counts on each
          // cow's record and lactation the same way.
          await recordMilkings({
            farmId,
            businessId,
            productId: product.id,
            productName: product.name,
            unit: product.unit,
            producedDate: addDate,
            entries,
          });
        } else {
          await addInventoryBatch({ businessId, productId: product.id, producedDate: addDate, quantity: addTotal });
        }
      },
      `Added ${round3(addTotal)} ${unit}.`,
      () => {
        setAddQty("");
        setPerAnimal({});
        setAdding(false);
      },
    );
  };

  const draftProblem = draft ? validateProduct(draft) : null;
  const dirty = product !== null && draft !== null && JSON.stringify(draft) !== JSON.stringify(draftOf(product));
  const handleSave = () => {
    if (!product || !draft || draftProblem) return;
    void run(
      "details",
      async () => {
        await updateProduct(product.id, draft);
      },
      "Saved.",
      () => setEditing(false),
    );
  };
  // Its settings are put away until Edit: the page is for its stock.
  const startEdit = () => {
    if (!product) return;
    setDraft(draftOf(product));
    setError(null);
    setEditing(true);
  };
  // What was typed is dropped: Edit starts again from what's saved.
  const cancelEdit = () => {
    setError(null);
    setEditing(false);
  };

  if (result.state === "ok" && !product) {
    return (
      <OpsShell>
        <PageHeader eyebrow={<Link to="/store/products">Products</Link>} title="Product" />
        <Callout>
          No product #{id} on this farm. Back to <Link to="/store/products">Products</Link>.
        </Callout>
      </OpsShell>
    );
  }

  const stock = product ? Number(product.onHand) : 0;
  const value = product ? worth(stock, product.price) : null;
  const weekly = product && ok ? weeklyCommitment(ok.schedules, product.id) : 0;

  return (
    <OpsShell>
      <PageHeader
        eyebrow={<Link to="/store/products">Products</Link>}
        title={
          product ? (
            <span className="product-title">
              <ProductIcon product={product} size={34} />
              {product.name}
            </span>
          ) : (
            "Product"
          )
        }
        actions={
          product && !editing ? (
            <Button variant="filled" onClick={startEdit}>
              Edit
            </Button>
          ) : undefined
        }
      />

      {result.state === "loading" && <p className="products-note">Loading…</p>}
      {result.state === "error" && <p className="products-note products-note--error">{result.message}</p>}

      {product && position && draft && (
        <>
          <SaveToast note={note} onDone={() => setNote(null)} />

          <div className="stat-row product-stats">
            <StatTile value={stock} unit={unit} label="Stock" />
            <StatTile value={position.reserved} unit={unit} label="Reserved" />
            <StatTile value={position.available} unit={unit} label="Available" />
            <StatTile value={priceWords(product.price)} unit={`/ ${unit}`} label="Price" />
            <StatTile value={value === null ? "—" : money(value)} label="Value" />
            {weekly > 0 && <StatTile value={weekly} unit={unit} label="Held weekly" />}
          </div>

          {/* ── its settings ── */}
          {editing && (
            <section className="product-box" aria-label="Details">
              <div className="product-box__head">
                <h2 className="product-box__title">Details</h2>
                <span style={{ display: "flex", gap: 8 }}>
                  <Button variant="filled" size="sm" disabled={busy || !dirty || draftProblem !== null} onClick={handleSave}>
                    {busy && dirty ? "Saving…" : "Save"}
                  </Button>
                  <Button size="sm" disabled={busy} onClick={cancelEdit}>
                    Cancel
                  </Button>
                </span>
              </div>
              <ProductForm draft={draft} onChange={setDraft} />
              {dirty && draftProblem && <p className="products-note">{draftProblem}</p>}
              {errorAt("details") && <p className="products-note products-note--error">{errorAt("details")}</p>}
            </section>
          )}

          {/* ── what's on hand ── */}
          <section className="product-box" aria-label="Inventory">
            <div className="product-box__head">
              <h2 className="product-box__title">Inventory</h2>
              <Button
                size="sm"
                variant={adding ? "filled" : undefined}
                onClick={() => {
                  setAdding((v) => !v);
                  setOpen(null);
                  setError(null);
                }}
              >
                {adding ? "Cancel" : "+ Add"}
              </Button>
            </div>

            {adding && (
              <div className="batch-form" role="group" aria-label="Add inventory">
                <label>
                  <div className="eyebrow">Came in</div>
                  <input
                    className="order-select"
                    type="date"
                    max={todayLocal()}
                    value={addDate}
                    onChange={(e) => setAddDate(e.target.value)}
                    aria-label="Came in"
                  />
                </label>
                <label>
                  <div className="eyebrow">Qty ({unit})</div>
                  <input
                    className="order-select"
                    style={{ width: 110 }}
                    type="number"
                    min="0"
                    step="0.001"
                    inputMode="decimal"
                    value={usingPerAnimal ? String(perAnimalTotal) : addQty}
                    readOnly={usingPerAnimal}
                    onChange={(e) => setAddQty(e.target.value)}
                    aria-label="Quantity"
                  />
                </label>
                {isMilk && lactatingCows.length > 1 && (
                  <Button size="sm" onClick={() => setShowPerAnimal((v) => !v)} aria-expanded={showPerAnimal}>
                    Per cow
                  </Button>
                )}
                <Button variant="filled" size="sm" disabled={busy || !canAdd} onClick={handleAdd}>
                  {busy ? "Adding…" : "Add"}
                </Button>
                {creditOnlyCow && onlyCow && <p className="batch-entry__note">From {cowName(onlyCow.id)}</p>}
                {uncredited && addQty.trim() !== "" && (
                  <p className="batch-entry__note batch-entry__note--warn" role="note">
                    Not credited to a cow — use Per cow
                  </p>
                )}
                {isMilk && showPerAnimal && lactatingCows.length > 1 && (
                  <div className="per-animal">
                    <div className="per-animal__grid">
                      {lactatingCows.map((a) => (
                        <label key={a.id} className="per-animal__row">
                          <EarTag tag={a.ear_tag} accent="herd" />
                          <span className="per-animal__name">{a.barn_name ?? `Tag ${a.ear_tag}`}</span>
                          <input
                            className="per-animal__qty mono"
                            type="number"
                            min="0"
                            step="0.001"
                            inputMode="decimal"
                            placeholder="—"
                            aria-label={`${unit} from ${a.barn_name ?? a.ear_tag}`}
                            value={perAnimal[a.id] ?? ""}
                            onChange={(ev) => setPerAnimal((m) => ({ ...m, [a.id]: ev.target.value }))}
                          />
                        </label>
                      ))}
                    </div>
                    {perAnimalProblem && <p className="batch-form__error">{perAnimalProblem}</p>}
                  </div>
                )}
                {errorAt("add") && <p className="batch-form__error">{errorAt("add")}</p>}
              </div>
            )}

            {batches.length === 0 ? (
              <p className="products-note">None on hand.</p>
            ) : (
              <>
                {batches.length > 6 && <TableFilter view={batchView} label="Filter inventory" noun="batches" />}
                <GridRow cols={BATCH_COLS} mobileCols={BATCH_COLS_SM} as="header">
                  <SortHeader view={batchView} col="date">Came in</SortHeader>
                  <SortHeader view={batchView} col="from" className="hide-sm">From</SortHeader>
                  <SortHeader view={batchView} col="qty" className="text-right">Qty</SortHeader>
                  <SortHeader view={batchView} col="reserved" className="text-right hide-sm">Reserved</SortHeader>
                  <SortHeader view={batchView} col="available" className="text-right hide-sm">Available</SortHeader>
                  <SortHeader view={batchView} col="value" className="text-right hide-sm">Value</SortHeader>
                  <span />
                </GridRow>
                {batchView.rows.map((b) => {
                  // What can be taken out: the weekly hold doesn't stop spoiled milk being poured out.
                  const available = round3(Number(b.quantity) - Number(b.reserved));
                  const reserved = reservedOf(b);
                  const bValue = worth(Number(b.quantity), product.price);
                  const editing = open?.kind === "edit" && open.batchId === b.id ? open : null;
                  const taking = open?.kind === "takeOut" && open.batchId === b.id ? open : null;
                  const takeProblem = taking
                    ? validateDiscard({ quantity: taking.quantity, reason: taking.reason, available })
                    : null;
                  const editQty = editing ? Number(editing.quantity) : NaN;
                  const editProblem = editing
                    ? editing.date === ""
                      ? "Date?"
                      : editing.date > todayLocal()
                        ? "Not a future date"
                        : !(editQty > 0)
                          ? "Qty?"
                          : editQty < Number(b.reserved)
                            ? `At least ${b.reserved} — that's reserved`
                            : null
                    : null;
                  return (
                    <div key={b.id}>
                      <GridRow cols={BATCH_COLS} mobileCols={BATCH_COLS_SM} as="body" className="mono">
                        <span>
                          {dayLabel(b.produced_date)}
                          <span className="show-sm batch-from">{fromOf(b)}</span>
                        </span>
                        <span className="hide-sm" style={{ minWidth: 0 }}>
                          {fromOf(b)}
                        </span>
                        <span className="text-right">{Number(b.quantity)}</span>
                        <span className="text-right hide-sm" style={{ color: reserved ? undefined : "var(--ink-faint)" }}>
                          {reserved}
                        </span>
                        <span className="text-right hide-sm">{round3(Number(b.quantity) - reserved)}</span>
                        <span className="text-right hide-sm">{bValue === null ? "—" : money(bValue)}</span>
                        <span className="batch-acts">
                          {fromMilkings(b) ? (
                            <Link to="/milking" className="link-button mono" aria-label={`Edit ${b.produced_date} on the Milking page`}>
                              edit
                            </Link>
                          ) : (
                            <button
                              type="button"
                              className="link-button mono"
                              aria-label={`Edit batch ${b.produced_date}`}
                              onClick={() => {
                                setOpen({ kind: "edit", batchId: b.id, date: b.produced_date, quantity: String(Number(b.quantity)) });
                                setError(null);
                                setAdding(false);
                              }}
                            >
                              edit
                            </button>
                          )}
                          {available > 0 && (
                            <button
                              type="button"
                              className="link-button mono"
                              aria-label={`Take out of batch ${b.produced_date}`}
                              onClick={() => {
                                setOpen({ kind: "takeOut", batchId: b.id, quantity: "", reason: DISCARD_REASONS[0] });
                                setError(null);
                                setAdding(false);
                              }}
                            >
                              take out
                            </button>
                          )}
                        </span>
                      </GridRow>

                      {editing && (
                        <div className="batch-form" role="group" aria-label={`Edit batch ${b.produced_date}`}>
                          <label>
                            <div className="eyebrow">Came in</div>
                            <input
                              className="order-select"
                              type="date"
                              max={todayLocal()}
                              value={editing.date}
                              onChange={(e) => setOpen({ ...editing, date: e.target.value })}
                              aria-label="Came in"
                            />
                          </label>
                          <label>
                            <div className="eyebrow">Qty ({unit})</div>
                            <input
                              className="order-select"
                              style={{ width: 110 }}
                              type="number"
                              min={Number(b.reserved)}
                              step="0.001"
                              inputMode="decimal"
                              value={editing.quantity}
                              onChange={(e) => setOpen({ ...editing, quantity: e.target.value })}
                              aria-label="Quantity"
                            />
                          </label>
                          <Button
                            variant="filled"
                            size="sm"
                            disabled={busy || editProblem !== null}
                            onClick={() =>
                              void run(
                                "row",
                                () => editInventoryBatch({ batchId: b.id, producedDate: editing.date, quantity: editQty }),
                                "Saved.",
                                () => setOpen(null),
                              )
                            }
                          >
                            {busy ? "Saving…" : "Save"}
                          </Button>
                          <Button size="sm" disabled={busy} onClick={() => setOpen(null)}>
                            Cancel
                          </Button>
                          {editProblem && editing.quantity.trim() !== "" && <p className="batch-form__hint">{editProblem}</p>}
                          {errorAt("row") && <p className="batch-form__error">{errorAt("row")}</p>}
                        </div>
                      )}

                      {taking && (
                        <div className="batch-form" role="group" aria-label={`Take out of batch ${b.produced_date}`}>
                          <label>
                            <div className="eyebrow">Qty ({unit})</div>
                            <input
                              className="order-select"
                              style={{ width: 110 }}
                              type="number"
                              min="0"
                              max={available}
                              step="0.001"
                              inputMode="decimal"
                              placeholder={`max ${available}`}
                              value={taking.quantity}
                              onChange={(e) => setOpen({ ...taking, quantity: e.target.value })}
                              aria-label="Quantity to take out"
                            />
                          </label>
                          <label>
                            <div className="eyebrow">Reason</div>
                            <select
                              className="order-select"
                              value={taking.reason}
                              onChange={(e) => setOpen({ ...taking, reason: e.target.value })}
                              aria-label="Reason"
                            >
                              {DISCARD_REASONS.map((r) => (
                                <option key={r} value={r}>
                                  {r}
                                </option>
                              ))}
                            </select>
                          </label>
                          <Button
                            variant="filled"
                            size="sm"
                            disabled={busy || takeProblem !== null}
                            onClick={() =>
                              void run(
                                "row",
                                () =>
                                  discardInventory({
                                    productId: product.id,
                                    quantity: Number(taking.quantity),
                                    reason: taking.reason as DiscardReason,
                                    batchId: b.id,
                                  }),
                                `Took out ${Number(taking.quantity)} ${unit}.`,
                                () => setOpen(null),
                              )
                            }
                          >
                            {busy ? "Saving…" : "Take out"}
                          </Button>
                          <Button size="sm" disabled={busy} onClick={() => setOpen(null)}>
                            Cancel
                          </Button>
                          {takeProblem && taking.quantity.trim() !== "" && <p className="batch-form__hint">{takeProblem}</p>}
                          {errorAt("row") && <p className="batch-form__error">{errorAt("row")}</p>}
                        </div>
                      )}
                    </div>
                  );
                })}
                <NoMatches view={batchView} />
                <GridRow cols={BATCH_COLS} mobileCols={BATCH_COLS_SM} as="body" className="mono batch-total">
                  <span>Total</span>
                  <span className="hide-sm" />
                  <span className="text-right">{stock}</span>
                  <span className="text-right hide-sm">{position.reserved}</span>
                  <span className="text-right hide-sm">{position.available}</span>
                  <span className="text-right hide-sm">{value === null ? "—" : money(value)}</span>
                  <span />
                </GridRow>
              </>
            )}
          </section>

          {/* ── what's been sold ── */}
          <section className="product-box" aria-label="Sales">
            <div className="product-box__head">
              <h2 className="product-box__title">Sales</h2>
              {sales.length > 0 && (
                <span className="product-box__sum">
                  {soldQty} {unit} · {money(soldTotal)}
                </span>
              )}
            </div>
            {sales.length === 0 ? (
              <p className="products-note">None yet.</p>
            ) : (
              <>
                <TableFilter view={salesView} label="Filter sales" noun="sales" />
                <GridRow cols={SALE_COLS} mobileCols={SALE_COLS_SM} as="header">
                  <SortHeader view={salesView} col="date">Date</SortHeader>
                  <SortHeader view={salesView} col="customer">Customer</SortHeader>
                  <SortHeader view={salesView} col="qty" className="text-right">Qty</SortHeader>
                  <SortHeader view={salesView} col="price" className="text-right hide-sm">Price</SortHeader>
                  <SortHeader view={salesView} col="total" className="text-right">Total</SortHeader>
                  <SortHeader view={salesView} col="paid" className="hide-sm">Paid</SortHeader>
                </GridRow>
                {salesView.rows.map((o) => {
                  const c = customerById.get(o.customer_id);
                  return (
                    <GridRow key={o.id} cols={SALE_COLS} mobileCols={SALE_COLS_SM} as="body" className="mono">
                      <span>{o.picked_up_date ? whenLabel(o.picked_up_date) : "—"}</span>
                      <span style={{ minWidth: 0 }}>
                        {c ? <Link to={`/store/customers/${c.id}`}>{customerName(c)}</Link> : "—"}
                      </span>
                      <span className="text-right">{Number(o.quantity)}</span>
                      <span className="text-right hide-sm">{o.unit_price === null ? "—" : money(Number(o.unit_price))}</span>
                      <span className="text-right">{o.total_cost === null ? "—" : money(Number(o.total_cost))}</span>
                      <span className="hide-sm">{o.payment_method ?? "—"}</span>
                    </GridRow>
                  );
                })}
                <NoMatches view={salesView} />
              </>
            )}
          </section>

          {/* ── what's been taken out ── */}
          <section className="product-box" aria-label="Taken out">
            <div className="product-box__head">
              <h2 className="product-box__title">Taken out</h2>
              {takenOut.length > 0 && (
                <span className="product-box__sum">
                  {takenQty} {unit}
                </span>
              )}
            </div>
            {takenOut.length === 0 ? (
              <p className="products-note">None.</p>
            ) : (
              <>
                <TableFilter view={takenView} label="Filter taken out" noun="entries" />
                <GridRow cols={TAKEN_COLS} mobileCols={TAKEN_COLS_SM} as="header">
                  <SortHeader view={takenView} col="date">Date</SortHeader>
                  <SortHeader view={takenView} col="from" className="hide-sm">From</SortHeader>
                  <SortHeader view={takenView} col="reason">Reason</SortHeader>
                  <SortHeader view={takenView} col="qty" className="text-right">Qty</SortHeader>
                </GridRow>
                {takenView.rows.map((d) => (
                  <GridRow key={d.id} cols={TAKEN_COLS} mobileCols={TAKEN_COLS_SM} as="body" className="mono">
                    <span>
                      {d.created_at ? whenLabel(d.created_at) : d.batch_produced_date ? dayLabel(d.batch_produced_date) : "—"}
                    </span>
                    <span className="hide-sm">{d.batch_produced_date ? dayLabel(d.batch_produced_date) : "—"}</span>
                    <span style={{ minWidth: 0 }}>
                      {d.reason}
                      {d.auto_remainder && <span style={{ color: "var(--ink-muted)" }}> · auto</span>}
                    </span>
                    <span className="text-right">{Number(d.quantity)}</span>
                  </GridRow>
                ))}
                <NoMatches view={takenView} />
              </>
            )}
          </section>
        </>
      )}
    </OpsShell>
  );
}

const BATCH_COLS = "120px 1fr 80px 90px 90px 100px 130px";
const BATCH_COLS_SM = "1fr 56px 84px";
const SALE_COLS = "120px 1fr 70px 90px 100px 100px";
const SALE_COLS_SM = "96px 1fr 50px 84px";
const TAKEN_COLS = "120px 120px 1fr 80px";
const TAKEN_COLS_SM = "96px 1fr 60px";

const EMPTY_ANIMALS: RealAnimal[] = [];
const EMPTY_BATCHES: RealBatch[] = [];
const EMPTY_ORDERS: RealOrder[] = [];
