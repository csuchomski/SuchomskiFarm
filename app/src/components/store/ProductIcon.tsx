import type { ReactNode } from "react";
import { PRODUCT_ICONS, iconFor, iconLabel, type ProductIconKey } from "../../lib/product-icons";
import "./product-icon.css";

/** Line drawings on a 24-unit square, in the current text colour. */
const DRAWINGS: Record<ProductIconKey, ReactNode> = {
  milk: (
    <>
      <path d="M9.5 2.5h5M10 2.5v3L7.5 9v10.5a2 2 0 0 0 2 2h5a2 2 0 0 0 2-2V9L14 5.5v-3" />
      <path d="M7.5 13h9" />
    </>
  ),
  eggs: <path d="M12 3c-3.6 0-6.5 5.6-6.5 10.2a6.5 6.5 0 0 0 13 0C18.5 8.6 15.6 3 12 3z" />,
  beef: (
    <>
      <path d="M4.5 10c0-4 3.6-6.5 8-6.5S20 6.5 20 10.5s-2.8 6-6 7l-3.6 2.8c-1.2.9-2.9.1-3-1.4l-.2-1.9C5.6 15.4 4.5 13 4.5 10z" />
      <circle cx="13" cy="10" r="2.2" />
    </>
  ),
  pork: (
    <>
      <circle cx="12" cy="13" r="7" />
      <ellipse cx="12" cy="15" rx="2.8" ry="2" />
      <path d="M7.2 8 5.5 3.8 9.4 6.2M16.8 8l1.7-4.2-3.9 2.4" />
      <path d="M11 15h.01M13 15h.01M9.3 11.2h.01M14.7 11.2h.01" />
    </>
  ),
  chicken: (
    <>
      <path d="M13.5 4a6 6 0 1 1 3.2 10.9c-1.6.2-2.8-.1-3.6-.9L9.6 17.5" />
      <path d="M13.5 4c-2.4.9-4 3.1-4 5.6 0 1.4.4 2.6 1.4 3.6" />
      <path d="M9.6 17.5a1.9 1.9 0 1 1-2.6 2.6 1.9 1.9 0 1 1-2.6-2.6 1.9 1.9 0 1 1 2.6-2.6" />
    </>
  ),
  lamb: (
    <>
      <path d="M8 8.5a2.6 2.6 0 0 1 4.2-1.3 2.6 2.6 0 0 1 4.3.6 2.6 2.6 0 0 1 2.4 4.3 2.6 2.6 0 0 1-2.1 4 2.6 2.6 0 0 1-4.2.9 2.6 2.6 0 0 1-4.1-.9 2.6 2.6 0 0 1-1.2-4.4A2.6 2.6 0 0 1 8 8.5z" />
      <path d="M7.4 10.6c-1.8-.4-3.4.6-3.4 2.1s1.4 2.4 3.1 2" />
      <path d="M10 17.6v3M15 17.6v3" />
    </>
  ),
  cheese: (
    <>
      <path d="M3 17.5 11 6l10 5.5v6H3z" />
      <path d="M3 17.5h18M3 17.5v2h18v-2" />
      <circle cx="10" cy="13.5" r="1.3" />
      <circle cx="15.5" cy="14" r="1" />
    </>
  ),
  yogurt: (
    <>
      <path d="M5 5.5h14v3H5z" />
      <path d="M6 8.5h12l-1.4 11.6a1 1 0 0 1-1 .9H8.4a1 1 0 0 1-1-.9L6 8.5z" />
      <path d="M7.2 13h9.6" />
    </>
  ),
  butter: (
    <>
      <path d="M3 13.5 7 8.5h14l-4 5H3z" />
      <path d="M3 13.5v5h14v-5M17 18.5l4-5v-5" />
      <path d="M9 11h6" />
    </>
  ),
  honey: (
    <>
      <path d="M8 3.5h8v3H8z" />
      <path d="M7 6.5h10a2 2 0 0 1 2 2V18a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8.5a2 2 0 0 1 2-2z" />
      <path d="M5 11.5h4.5v2.2a1.2 1.2 0 0 0 2.4 0v-2.2H19" />
    </>
  ),
  vegetables: (
    <>
      <path d="M15.6 8.4c-2.2-2.2-5.4-.6-7 2L3.8 20.2l9.8-4.8c2.6-1.6 4.2-4.8 2-7z" />
      <path d="M15.6 8.4 20 4M16.5 4.2l-.6 3.9M20 7.5l-3.9.6" />
      <path d="M8.8 13.2l1.6 1.6M7 16.5l1.3 1.3M11.5 11l1.4 1.4" />
    </>
  ),
  fruit: (
    <>
      <path d="M12 7.3C10 5.8 5.8 6 5.3 10.6 4.8 15.5 8 21 10.6 21c.8 0 .9-.5 1.4-.5s.6.5 1.4.5C16 21 19.2 15.5 18.7 10.6 18.2 6 14 5.8 12 7.3z" />
      <path d="M12 7.3c0-2.1.9-3.6 2.9-4.3" />
    </>
  ),
  bread: (
    <>
      <path d="M5 11.2A3.6 3.6 0 0 1 6.4 4.5h11.2a3.6 3.6 0 0 1 1.4 6.7V19a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-7.8z" />
      <path d="M9 9.5 10.5 8M12.5 9.5 14 8" />
    </>
  ),
  soap: (
    <>
      <rect x="3.5" y="11" width="14" height="8.5" rx="2" />
      <circle cx="17.5" cy="6" r="2" />
      <circle cx="20.5" cy="9.5" r="1.2" />
      <circle cx="13" cy="5.5" r="1.3" />
    </>
  ),
  flowers: (
    <>
      <circle cx="12" cy="8" r="2" />
      <path d="M12 6a2.6 2.6 0 1 1 3.8 1.7A2.6 2.6 0 1 1 14 12a2.6 2.6 0 1 1-4 0 2.6 2.6 0 1 1-1.8-4.3A2.6 2.6 0 1 1 12 6z" />
      <path d="M12 12.6V21M12 17c-1.6-1.6-3.6-2-5-1.6.4 1.6 2.4 2.6 5 1.6z" />
    </>
  ),
  hay: (
    <>
      <rect x="3" y="7.5" width="18" height="11.5" rx="1" />
      <path d="M3 11.3h18M3 15.1h18M8 7.5V19M16 7.5V19" />
    </>
  ),
  other: (
    <>
      <path d="M3.5 7.8 12 3.2l8.5 4.6v8.4L12 20.8l-8.5-4.6z" />
      <path d="M3.5 7.8 12 12.4l8.5-4.6M12 12.4v8.4" />
    </>
  ),
};

export function ProductIconGlyph({ icon, size = 24, title }: { icon: ProductIconKey; size?: number; title?: string }) {
  return (
    <svg
      className="product-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-icon={icon}
    >
      {DRAWINGS[icon]}
    </svg>
  );
}

/** A product's picture: its own choice, or one worked out from what it is. */
export function ProductIcon({
  product,
  size = 24,
}: {
  product: { icon?: string | null; name?: string | null; type_code?: string | null };
  size?: number;
}) {
  return <ProductIconGlyph icon={iconFor(product)} size={size} />;
}

/** Every picture, one pressed. */
export function IconPicker({ value, onChange }: { value: ProductIconKey; onChange: (key: ProductIconKey) => void }) {
  return (
    <div className="icon-picker" role="radiogroup" aria-label="Icon">
      {PRODUCT_ICONS.map(({ key }) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          aria-label={iconLabel(key)}
          title={iconLabel(key)}
          className={`icon-picker__choice${value === key ? " icon-picker__choice--on" : ""}`}
          onClick={() => onChange(key)}
        >
          <ProductIconGlyph icon={key} size={26} />
        </button>
      ))}
    </div>
  );
}
