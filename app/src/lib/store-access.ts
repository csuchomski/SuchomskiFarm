import { supabase } from "./supabase";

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

/** Join a farm's queue. Asking again changes nothing and says where they stand. */
export async function requestStoreAccess(businessId: number): Promise<AskResult> {
  const { data, error } = await supabase.rpc("request_store_access", { p_business_id: businessId });
  if (error) throw new Error(error.message);
  return data as AskResult;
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

/** The farm's owner, letting someone in or turning them away. */
export async function decideStoreAccess(
  businessId: number,
  customerId: string,
  status: "approved" | "declined",
): Promise<void> {
  const { error } = await supabase.rpc("decide_store_access", {
    p_business_id: businessId,
    p_customer_id: customerId,
    p_status: status,
  });
  if (error) throw new Error(error.message);
}
