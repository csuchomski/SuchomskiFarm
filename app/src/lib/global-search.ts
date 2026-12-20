import { supabase } from "./supabase";
import { animalPath, fetchAnimals } from "./herd";
import { customerName, fetchCustomers } from "./orders";
import { alerts, groupsForModules, settings, topLevel } from "../components/shell/nav";
import { formatPhone } from "./phone";

/**
 * The search box in the top bar: animals, customers, products, and
 * Grazerbook's own pages, found as you type.
 *
 * It searches what the pages already read, through the same policies, so it
 * can't find anything the page itself wouldn't show you: animals on this
 * farm, the business's customers (the owner's), its products.
 */

export type SearchKind = "animal" | "customer" | "product" | "page";

export interface SearchItem {
  kind: SearchKind;
  /** What the result says, large. */
  label: string;
  /** The line under it: tag, email, the section it's in. */
  detail: string;
  /** Where choosing it goes. */
  to: string;
  /** Other words it answers to: a tag, an email, a phone number. */
  also: string[];
}

export const KIND_LABEL: Record<SearchKind, string> = {
  animal: "Animal",
  customer: "Customer",
  product: "Product",
  page: "Page",
};

/**
 * Pages worth finding by name that the menu folds into a section: the menu
 * lists Milking, but people look for "lactations" or "calvings". Each with
 * the module it belongs to, so a business without a herd isn't offered one.
 */
const MORE_PAGES: { label: string; to: string; module: string | null; section: string }[] = [
  { label: "Milkings", to: "/milkings", module: "herd", section: "Milking" },
  { label: "Lactations", to: "/lactations", module: "herd", section: "Milking" },
  { label: "Breedings", to: "/breedings", module: "herd", section: "Breeding" },
  { label: "Calvings", to: "/calvings", module: "herd", section: "Breeding" },
  { label: "Sires", to: "/sires", module: "herd", section: "Breeding" },
  { label: "Genetics", to: "/genetics", module: "herd", section: "Animals" },
  { label: "Breeds", to: "/breeds", module: "herd", section: "Settings" },
  { label: "Grazing plan", to: "/grazing/plan", module: "herd", section: "Grazing" },
  { label: "Mobs", to: "/grazing/mobs", module: "herd", section: "Grazing" },
  { label: "Rotation", to: "/grazing/rotation", module: "herd", section: "Grazing" },
  { label: "Payment record", to: "/grazing/payment-record", module: "herd", section: "Grazing" },
  { label: "Weekly pickups", to: "/store/schedules", module: "store", section: "Store" },
  { label: "Accounts", to: "/books/accounts", module: "books", section: "Books" },
  { label: "Farm store", to: "/shop", module: "store", section: "Store" },
];

/** The pages this business can open: the menu, and the ones folded into it. */
export function pageItems(modules: string[]): SearchItem[] {
  const items: SearchItem[] = [topLevel, alerts, settings]
    .filter((p) => p.to)
    .map((p) => ({ kind: "page", label: p.label, detail: "Page", to: p.to!, also: [] }));
  for (const group of groupsForModules(modules)) {
    for (const item of group.items) {
      if (!item.to) continue;
      items.push({ kind: "page", label: item.label, detail: group.heading, to: item.to, also: [group.heading] });
    }
  }
  for (const p of MORE_PAGES) {
    if (p.module !== null && !modules.includes(p.module)) continue;
    if (items.some((i) => i.to === p.to)) continue;
    items.push({ kind: "page", label: p.label, detail: p.section, to: p.to, also: [p.section] });
  }
  return items;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
/** Phone numbers match on digits alone: "5550142" finds "555-0142". */
const digits = (s: string) => s.replace(/\D/g, "");

/**
 * How well an item answers the query: higher is better, 0 is no match.
 * The whole label first, then the start of the label, the start of any word
 * in it, a tag or email or phone, and last anywhere in the label.
 */
export function scoreItem(item: SearchItem, query: string): number {
  const q = norm(query);
  if (!q) return 0;
  const label = norm(item.label);
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.split(/[\s\-·,./]+/).some((w) => w.startsWith(q))) return 60;
  const qDigits = digits(q);
  for (const a of item.also) {
    const n = norm(a);
    if (n === q) return 70;
    if (n.startsWith(q)) return 50;
    if (qDigits.length >= 3 && digits(n).includes(qDigits)) return 45;
    if (n.includes(q)) return 30;
  }
  if (label.includes(q)) return 25;
  return 0;
}

/** The best matches, best first; ties keep the order they were given in. */
export function searchItems(items: SearchItem[], query: string, limit = 8): SearchItem[] {
  return items
    .map((item, i) => ({ item, i, score: scoreItem(item, query) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((r) => r.item);
}

/**
 * Everything the box can find for this business, read once when the box is
 * first used. A part that can't be read is left out rather than failing the
 * rest: the pages are always there.
 */
export async function loadSearchItems(input: {
  farmId: string | null;
  businessId: number | null;
  modules: string[];
  isOwner: boolean;
}): Promise<SearchItem[]> {
  const { farmId, businessId, modules, isOwner } = input;
  const hasStore = modules.includes("store");
  const [animals, customers, products] = await Promise.all([
    farmId && modules.includes("herd") ? fetchAnimals(farmId).catch(() => []) : Promise.resolve([]),
    businessId !== null && hasStore && isOwner ? fetchCustomers(businessId).catch(() => []) : Promise.resolve([]),
    businessId !== null && hasStore
      ? Promise.resolve(supabase.from("products").select("id, name, unit").eq("business_id", businessId).order("name"))
          .then(({ data }) => (data ?? []) as { id: number; name: string; unit: string }[])
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const items: SearchItem[] = [];
  for (const a of animals) {
    const tag = (a.ear_tag ?? "").trim();
    items.push({
      kind: "animal",
      label: a.barn_name?.trim() || (tag ? `Tag ${tag}` : "Unnamed animal"),
      detail: [tag && `Tag ${tag}`, a.class, a.status !== "active" ? a.status : null].filter(Boolean).join(" · "),
      to: animalPath(a),
      also: [tag].filter(Boolean),
    });
  }
  for (const c of customers) {
    const name = customerName(c);
    items.push({
      kind: "customer",
      label: name,
      detail: [c.email && c.email !== name ? c.email : null, formatPhone(c.phone)].filter(Boolean).join(" · ") || "Customer",
      to: `/store/customers/${c.id}`,
      // The number as typed and as shown, so either finds them.
      also: [c.email, c.phone, formatPhone(c.phone)].filter((v): v is string => Boolean(v)),
    });
  }
  for (const p of products) {
    items.push({
      kind: "product",
      label: p.name,
      detail: `Product · by the ${p.unit}`,
      to: `/store/products?product=${p.id}`,
      also: [],
    });
  }
  return [...items, ...pageItems(modules)];
}
