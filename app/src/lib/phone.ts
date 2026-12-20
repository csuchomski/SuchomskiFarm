/**
 * Phone numbers, shown one way however they were typed.
 *
 * Customers type "4146988390", "414-698-8390", "(414) 698 8390" or
 * "+1 414.698.8390"; they're all one number, and every page shows it as
 * (414) 698-8390. Anything that isn't a US number — too short, too long, an
 * international number — is shown as it was typed, trimmed, rather than
 * forced into a shape that would misread it.
 *
 * Display only: what's stored is what was typed.
 */
export function formatPhone(raw: string | null | undefined): string {
  const typed = (raw ?? "").trim();
  if (typed === "") return "";
  // An extension stays as typed after the number: "x12", "ext. 12".
  const ext = typed.match(/\s*(?:x|ext\.?|extension)\s*(\d+)\s*$/i);
  const main = ext ? typed.slice(0, ext.index) : typed;
  if (/[^\d\s().+\-]/.test(main)) return typed;
  let digits = main.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return typed;
  const pretty = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return ext ? `${pretty} ext. ${ext[1]}` : pretty;
}

/** For a tel: link: the digits a phone dials, with +1 for a US number. */
export function telHref(raw: string | null | undefined): string {
  const typed = (raw ?? "").trim();
  const digits = typed.replace(/[^\d+]/g, "");
  if (/^\d{10}$/.test(digits)) return `tel:+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `tel:+${digits}`;
  return `tel:${digits}`;
}
