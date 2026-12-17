import qrcode from "qrcode-generator";

/**
 * Paying a farm on Venmo without hunting for it.
 *
 * The farm's pay link is its Venmo profile (venmo.com/u/name). A profile
 * link opens Venmo on the right person but leaves the customer to type the
 * amount and a note. These build the links that fill both in:
 *
 * - `app` — venmo.com/{name}?txn=pay&amount=…&note=… — the long-standing
 *   form. On a phone it hands straight to the Venmo app with the payment
 *   ready to send. It is also what the QR code carries, since a QR is
 *   scanned with a phone.
 * - `web` — account.venmo.com/pay?…&recipients={name} — the same payment
 *   in Venmo's website, for someone at a computer with no phone to hand.
 *
 * Venmo doesn't document either; both are widely used. If one stops
 * pre-filling, Venmo still opens on the farm and the customer types the
 * amount, which is where things were before.
 */

/** Paths under venmo.com that are pages, not people. */
const NOT_A_PERSON = new Set(["u", "pay", "code", "account", "signup", "login", "legal", "about", "business", "settings"]);

/** The Venmo username a farm's pay link points at, when it points at one. */
export function venmoUser(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || !(host === "venmo.com" || host.endsWith(".venmo.com"))) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const name = parts[0]?.toLowerCase() === "u" ? parts[1] : parts.length === 1 ? parts[0] : undefined;
  if (!name || NOT_A_PERSON.has(name.toLowerCase())) return null;
  // Venmo usernames are letters, digits, hyphens and underscores.
  return /^[A-Za-z0-9_-]{1,30}$/.test(name) ? name : null;
}

/** "Milk pickup, 6 gallon, Dec 17 - Suchomski Family Farm" */
export function venmoNote(input: {
  product: string;
  quantity: number;
  unit: string;
  todayIso: string;
  farm?: string | null;
}): string {
  const [y, m, d] = input.todayIso.split("-").map(Number);
  // Built from its parts: a bare "2026-12-17" parses as UTC midnight, which
  // is the day before in Wisconsin.
  const day = new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const qty = Math.round(input.quantity * 1000) / 1000;
  const farm = input.farm?.trim();
  return `${input.product} pickup, ${qty} ${input.unit}, ${day}${farm ? ` - ${farm}` : ""}`;
}

export function venmoPayLinks(user: string, amount: number, note: string): { app: string; web: string } {
  const amt = amount.toFixed(2);
  const n = encodeURIComponent(note);
  const who = encodeURIComponent(user);
  return {
    app: `https://venmo.com/${who}?txn=pay&amount=${amt}&note=${n}`,
    web: `https://account.venmo.com/pay?txn=pay&recipients=${who}&amount=${amt}&note=${n}`,
  };
}

/**
 * A QR code as one SVG path, so it draws crisp at any size with no canvas
 * or image. `size` includes a two-module quiet margin on every side, which
 * phone cameras need to find the code.
 */
export function qrPath(text: string): { size: number; d: string } {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (q.isDark(r, c)) d += `M${c + 2} ${r + 2}h1v1h-1z`;
    }
  }
  return { size: n + 4, d };
}
