import { supabase } from "./supabase";
import { functionErrorText } from "./function-errors";

/**
 * Who may shop at a farm's store (migration 082). A new customer asks the
 * first time they sign in to a farm's store, and waits until the farm's
 * owner approves them. The farm's own people never ask. The database holds
 * the rule — an unapproved customer can't reserve or start a weekly pickup —
 * so these only say where someone stands and pass decisions on.
 */

export type AccessStatus = "pending" | "approved" | "declined";

/** What asking returns: where they stand, or "member" for the farm's own. */
export type AskResult = AccessStatus | "member";

/** Where the signed-in customer stands with each farm they've asked. */
export async function fetchMyStoreAccess(userId: string): Promise<Map<number, AccessStatus>> {
  const { data, error } = await supabase.from("store_access").select("business_id, status").eq("customer_id", userId);
  if (error) throw new Error(`store_access: ${error.message}`);
  return new Map(((data ?? []) as { business_id: number; status: AccessStatus }[]).map((r) => [r.business_id, r.status]));
}

/**
 * Join a farm's queue. Asking again changes nothing and says where they
 * stand.
 *
 * Through the request-store-access Edge Function, which asks the database
 * as the customer and, for a new request, emails the farm's owner that
 * someone is waiting. A refusal (4xx) is the database's answer and is
 * passed on. If the function can't be reached at all, the database is asked
 * directly: the customer still joins the queue and the farm still gets its
 * in-app alert, only without the email.
 */
export async function requestStoreAccess(businessId: number): Promise<AskResult> {
  const { data, error } = await supabase.functions.invoke("request-store-access", { body: { businessId } });
  if (!error) return (data as { status: AskResult }).status;
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response && context.status >= 400 && context.status < 500) {
    throw new Error(await functionErrorText(error));
  }
  const { data: direct, error: directError } = await supabase.rpc("request_store_access", { p_business_id: businessId });
  if (directError) throw new Error(directError.message);
  return direct as AskResult;
}

export interface AccessRow {
  status: AccessStatus;
  requestedAt: string;
  decidedAt: string | null;
}

/** Everyone who has asked to shop at this farm, by customer id. */
export async function fetchStoreAccess(businessId: number): Promise<Map<string, AccessRow>> {
  const { data, error } = await supabase
    .from("store_access")
    .select("customer_id, status, requested_at, decided_at")
    .eq("business_id", businessId);
  if (error) throw new Error(`store_access: ${error.message}`);
  return new Map(
    (
      (data ?? []) as { customer_id: string; status: AccessStatus; requested_at: string; decided_at: string | null }[]
    ).map((r) => [r.customer_id, { status: r.status, requestedAt: r.requested_at, decidedAt: r.decided_at }]),
  );
}

/** What deciding did: whether an approval email went, and if not, why. */
export interface Decided {
  emailed: boolean;
  /** Why no email went, when one would have: no key, no address, a failure. */
  emailNote: string | null;
}

/**
 * The farm's owner, letting someone in or turning them away.
 *
 * Through the decide-store-access Edge Function, which makes the decision
 * as you (decide_store_access, owner only) and then emails someone newly
 * approved that the store is open to them. Sending needs the Resend key,
 * which lives with the function and never in the browser. The decision
 * stands whether or not the email goes.
 */
export async function decideStoreAccess(
  businessId: number,
  customerId: string,
  status: "approved" | "declined",
): Promise<Decided> {
  const { data, error } = await supabase.functions.invoke("decide-store-access", {
    body: { businessId, customerId, status },
  });
  if (error) throw new Error(await functionErrorText(error));
  const out = (data ?? {}) as { emailed?: unknown; emailNote?: unknown };
  return { emailed: out.emailed === true, emailNote: typeof out.emailNote === "string" ? out.emailNote : null };
}

/** What to tell the farmer once someone is approved. */
export function approvedNote(name: string, decided: Decided): string {
  if (decided.emailed) return `${name} can shop at the store now. We emailed them to say so.`;
  if (decided.emailNote) return `${name} can shop at the store now. No email went: ${decided.emailNote}`;
  return `${name} can shop at the store now.`;
}
