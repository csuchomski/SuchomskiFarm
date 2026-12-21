/**
 * The picture on a product: products.icon holds one of these keys.
 *
 * A product with no icon set — or one set before these keys existed, like
 * "Milk" and "Egg" — still gets one, worked out from its type and name, so
 * nothing shows blank.
 */

export const PRODUCT_ICONS = [
  { key: "milk", label: "Milk" },
  { key: "eggs", label: "Eggs" },
  { key: "beef", label: "Beef" },
  { key: "pork", label: "Pork" },
  { key: "chicken", label: "Chicken" },
  { key: "lamb", label: "Lamb" },
  { key: "cheese", label: "Cheese" },
  { key: "yogurt", label: "Yogurt" },
  { key: "butter", label: "Butter" },
  { key: "honey", label: "Honey" },
  { key: "vegetables", label: "Vegetables" },
  { key: "fruit", label: "Fruit" },
  { key: "bread", label: "Bread" },
  { key: "soap", label: "Soap" },
  { key: "flowers", label: "Flowers" },
  { key: "hay", label: "Hay" },
  { key: "other", label: "Other" },
] as const;

export type ProductIconKey = (typeof PRODUCT_ICONS)[number]["key"];

const KEYS = new Set<string>(PRODUCT_ICONS.map((i) => i.key));
/** Values written before the keys above. */
const ALIASES: Record<string, ProductIconKey> = { egg: "eggs" };

const BY_NAME: [RegExp, ProductIconKey][] = [
  [/cheese/i, "cheese"],
  [/yog(h)?urt|kefir/i, "yogurt"],
  [/butter/i, "butter"],
  [/milk|cream/i, "milk"],
  [/egg/i, "eggs"],
  [/lamb|mutton|sheep/i, "lamb"],
  [/pork|bacon|ham\b|sausage|pig/i, "pork"],
  [/chicken|poultry|turkey|duck/i, "chicken"],
  [/beef|steak|ribeye|brisket|burger|quarter|half|whole/i, "beef"],
  [/honey/i, "honey"],
  [/bread|loaf|sourdough/i, "bread"],
  [/soap/i, "soap"],
  [/flower|bouquet/i, "flowers"],
  [/hay|straw|bale/i, "hay"],
  [/apple|berr|peach|pear|plum|fruit/i, "fruit"],
  [/vegetable|veg|carrot|tomato|potato|lettuce|greens|squash/i, "vegetables"],
];

const BY_TYPE: Record<string, ProductIconKey> = {
  milk: "milk",
  eggs: "eggs",
  meat: "beef",
  soap: "soap",
  honey: "honey",
  produce: "vegetables",
};

export function iconFor(p: { icon?: string | null; name?: string | null; type_code?: string | null }): ProductIconKey {
  const set = (p.icon ?? "").trim().toLowerCase();
  if (KEYS.has(set)) return set as ProductIconKey;
  if (ALIASES[set]) return ALIASES[set];
  const name = p.name ?? "";
  for (const [re, key] of BY_NAME) if (re.test(name)) return key;
  return (p.type_code && BY_TYPE[p.type_code]) || "other";
}

export const iconLabel = (key: ProductIconKey): string => PRODUCT_ICONS.find((i) => i.key === key)?.label ?? "Other";
