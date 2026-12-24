import { PRODUCT_TYPES, type ProductDraft } from "../../lib/store-data";
import { iconFor, type ProductIconKey } from "../../lib/product-icons";
import { IconPicker } from "./ProductIcon";

/**
 * A product's settings: for a new product and for changing one.
 *
 * The icon follows the name and type until one is picked — "Ribeye" shows
 * beef without anyone choosing it — so the picker always has one pressed.
 */
export function ProductForm({ draft, onChange }: { draft: ProductDraft; onChange: (d: ProductDraft) => void }) {
  const set = (patch: Partial<ProductDraft>) => onChange({ ...draft, ...patch });
  const icon = iconFor({ icon: draft.icon, name: draft.name, type_code: draft.typeCode });
  return (
    <div className="product-fields">
      <label>
        <div className="eyebrow">Name</div>
        <input className="order-select" value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label>
        <div className="eyebrow">Unit</div>
        <input
          className="order-select"
          value={draft.unit}
          placeholder="gallon"
          onChange={(e) => set({ unit: e.target.value })}
        />
      </label>
      <label>
        <div className="eyebrow">Price / unit</div>
        <input
          className="order-select"
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          placeholder="—"
          value={draft.price}
          onChange={(e) => set({ price: e.target.value })}
        />
      </label>
      <label>
        <div className="eyebrow">Type</div>
        <select className="order-select" value={draft.typeCode} onChange={(e) => set({ typeCode: e.target.value })}>
          <option value="">—</option>
          {PRODUCT_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <label>
        <div className="eyebrow">Expected / week</div>
        <input
          className="order-select"
          type="number"
          min="0"
          step="0.001"
          inputMode="decimal"
          placeholder="from history"
          value={draft.forecastOverride}
          onChange={(e) => set({ forecastOverride: e.target.value })}
        />
      </label>
      <label className="product-fields__check">
        <input
          type="checkbox"
          checked={draft.hideWhenEmpty}
          onChange={(e) => set({ hideWhenEmpty: e.target.checked })}
        />
        <span>Hide in store when out of stock</span>
      </label>
      <div className="product-fields__icon">
        <div className="eyebrow">Icon</div>
        <IconPicker value={icon} onChange={(key: ProductIconKey) => set({ icon: key })} />
      </div>
    </div>
  );
}
