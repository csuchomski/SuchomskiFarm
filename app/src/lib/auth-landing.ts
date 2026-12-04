/**
 * What an emailed sign-in link brought with it, read off the address the
 * page was opened at.
 *
 * A password-reset link from Supabase lands on the store with the session in
 * the fragment — `#access_token=…&type=recovery` — and the client takes it
 * from there, then clears the fragment and announces PASSWORD_RECOVERY. It
 * can announce that before React has subscribed to hear it, so the fragment
 * is read here first, when lib/supabase.ts loads, and kept.
 *
 * A link that's expired or been used already lands with
 * `#error=…&error_code=otp_expired&error_description=…` instead, and nothing
 * else says so.
 *
 * Pure — no client — so lib/supabase.ts can use it before it makes one.
 */
export type AuthLanding =
  | { kind: "recovery" }
  | { kind: "link-error"; expired: boolean; message: string }
  | null;

export function readAuthLanding(hash: string): AuthLanding {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  // A route ("#/shop") is not a callback.
  if (raw === "" || raw.startsWith("/")) return null;
  const params = new URLSearchParams(raw);
  if (params.get("type") === "recovery" && params.get("access_token")) return { kind: "recovery" };
  if (params.get("error") || params.get("error_code")) {
    const code = params.get("error_code") ?? "";
    return {
      kind: "link-error",
      expired: code === "otp_expired",
      message: params.get("error_description") ?? params.get("error") ?? "That link didn't work.",
    };
  }
  return null;
}

/** Supabase's own minimum, unless changed in the project's auth settings. */
export const MIN_PASSWORD = 6;

/** What's wrong with a new password and its repeat, or null. */
export function validateNewPassword(password: string, again: string): string | null {
  if (password.length < MIN_PASSWORD) return `At least ${MIN_PASSWORD} characters.`;
  if (again !== password) return "The two passwords don't match.";
  return null;
}
