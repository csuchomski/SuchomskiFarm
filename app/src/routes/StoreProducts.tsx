import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { OpsShell, PageHeader } from "../components/shell/OpsShell";
import { Button } from "../components/ui";
import { ProductIcon } from "../components/store/ProductIcon";
import { ProductForm } from "../components/store/ProductForm";
import {
  createProduct,
  fetchStoreData,
  money,
  priceWords,
  shortUnit,
  validateProduct,
  withWeeklyHold,
  worth,
  type ProductDraft,
  type ProductWithInventory,
} from "../lib/store-data";
import { fetchSchedules, heldForPickups, type Schedule } from "../lib/schedules";
import { todayLocal } from "../lib/local-time";
import { useWorkspace } from "../lib/workspace";
import "./store-products.css";

/**
 * Every product as a card: what's in stock, how much of it is promised to
 * orders, what's left to sell, and what it's worth. A card opens the
 * product's own page, where it's changed and its stock is managed.
 */

type Fetch =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; products: ProductWithInventory[]; schedules: Schedule[] };

const emptyDraft = (): ProductDraft => ({
  name: "",
  unit: "",
  price: "",
  forecastOverride: "",
  typeCode: "",
  icon: "",
  hideWhenEmpty: false,
});

export default function StoreProducts() {
  const { business, farmId } = useWorkspace();
  const businessId = business?.id ?? null;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [result, setResult] = useState<Fetch>({ state: "loading" });
  const [draft, setDraft] = useState<ProductDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (businessId === null) return;
    const [data, schedules] = await Promise.all([fetchStoreData({ businessId, farmId }), fetchSchedules(businessId)]);
    setResult({ state: "ok", products: data.products, schedules });
  }, [businessId, farmId]);

  useEffect(() => {
    let cancelled = false;
    setResult({ state: "loading" });
    load().catch(
      (err) => !cancelled && setResult({ state: "error", message: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      cancelled = true;
    };
  }, [load]);

  // The search box's old address for a product: send it to the product's page.
  const askedFor = Number(params.get("product"));
  if (askedFor) return <Navigate to={`/store/products/${askedFor}`} replace />;

  const problem = draft ? validateProduct(draft) : null;

  const handleCreate = async () => {
    if (!draft || problem || businessId === null) return;
    setBusy(true);
    setError(null);
    try {
      const made = await createProduct(businessId, draft);
      navigate(`/store/products/${made.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const products = result.state === "ok" ? result.products : [];

  return (
    <OpsShell>
      <PageHeader
        eyebrow="Store"
        title="Products"
        actions={
          <>
            <Link to="/store/forecast">
              <Button>Forecast</Button>
            </Link>
            <Button
              variant="filled"
              disabled={result.state !== "ok"}
              onClick={() => {
                setDraft(draft ? null : emptyDraft());
                setError(null);
              }}
            >
              {draft ? "Cancel" : "+ Product"}
            </Button>
          </>
        }
      />

      {result.state === "loading" && <p className="products-note">Loading…</p>}
      {result.state === "error" && <p className="products-note products-note--error">{result.message}</p>}

      {draft && (
        <section className="product-box" aria-label="New product">
          <div className="product-box__head">
            <h2 className="product-box__title">New product</h2>
          </div>
          <ProductForm draft={draft} onChange={setDraft} />
          <div className="product-box__actions">
            <Button variant="filled" size="sm" disabled={busy || problem !== null} onClick={() => void handleCreate()}>
              {busy ? "Saving…" : "Save"}
            </Button>
            {draft.name.trim() !== "" && problem && <span className="products-note">{problem}</span>}
            {error && <span className="products-note products-note--error">{error}</span>}
          </div>
        </section>
      )}

      {result.state === "ok" && (
        <div className="product-cards">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} held={heldForPickups(result.schedules, p.id, todayLocal())} />
          ))}
          {products.length === 0 && !draft && (
            <button type="button" className="product-card product-card--new" onClick={() => setDraft(emptyDraft())}>
              + Product
            </button>
          )}
        </div>
      )}
    </OpsShell>
  );
}

function ProductCard({ product: p, held }: { product: ProductWithInventory; held: number }) {
  const unit = shortUnit(p.unit);
  const stock = Number(p.onHand);
  // Weekly pickups coming up count as reserved.
  const { reserved, available } = withWeeklyHold(p, held);
  const value = worth(stock, p.price);
  const pct = (n: number) => (stock > 0 ? `${Math.max(0, Math.min(100, (n / stock) * 100))}%` : "0%");
  return (
    <Link to={`/store/products/${p.id}`} className="product-card" aria-label={p.name}>
      <div className="product-card__top">
        <span className="product-card__name">
          <ProductIcon product={p} size={26} />
          {p.name}
        </span>
        <span className="product-card__price mono">
          {priceWords(p.price)} / {unit}
        </span>
      </div>
      <div className="eyebrow">Stock</div>
      <div className={`product-card__stock mono${stock === 0 ? " product-card__zero" : ""}`}>
        {stock} <span className="product-card__unit">{unit}</span>
      </div>
      <div
        className="stock-bar"
        role="img"
        aria-label={`${reserved} reserved, ${available} available`}
      >
        <i className="stock-bar__reserved" style={{ width: pct(reserved) }} />
        <i className="stock-bar__available" style={{ width: pct(available) }} />
      </div>
      <div className={`product-card__legend mono${stock === 0 ? " product-card__zero" : ""}`}>
        <span>
          <b className="stock-key stock-key--reserved" />
          Reserved {reserved}
        </span>
        <span>
          <b className="stock-key stock-key--available" />
          Available {available}
        </span>
      </div>
      <div className="product-card__foot mono">
        <span>Value</span>
        <span>{value === null || stock === 0 ? "—" : money(value)}</span>
      </div>
      {p.hide_when_empty && Number(p.openToShop) <= 0 && <div className="product-card__hidden">Hidden in store</div>}
    </Link>
  );
}
