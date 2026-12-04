/**
 * Farms whose store has a site of its own.
 *
 * Grazerbook can host a store for any farm on it, at grazerbook.com/#/shop.
 * A farm with its own domain gets the same store built a second time and
 * published there (docs/store-site.md); for that farm, every "farm store"
 * link in Grazerbook goes to its own site instead.
 *
 * In code rather than the database because a site is a deployment — a
 * repository, a domain, DNS — and adding one is never only a setting.
 */
export const STORE_SITES: Readonly<Record<number, string>> = {
  5: "https://suchomskifarm.com/store/", // Suchomski Family Farm
};

/** Where the farm's people work: Grazerbook itself. */
export const GRAZERBOOK_URL = "https://grazerbook.com/";

/** A farm's own store site, or null if its store is grazerbook.com/#/shop. */
export const storeSiteFor = (businessId: number | null | undefined): string | null =>
  businessId == null ? null : (STORE_SITES[businessId] ?? null);

/**
 * The one farm a store build is for, when it's a farm's own site —
 * VITE_STORE_BUSINESS_ID, from .env.store. Null on grazerbook.com, whose
 * store shows every farm a customer can buy from.
 */
export const storeBuildFarm: number | null = (() => {
  const raw = import.meta.env.VITE_STORE_BUSINESS_ID;
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
})();
