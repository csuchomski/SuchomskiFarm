// delete-customer — the farm's Delete on a customer's page, login included.
//
// public.delete_customer (024, 056) removes a customer's profile once they
// have no orders with the farm. Their login was left behind, because
// removing one needs the service-role key and the app never has it. That
// left a login with no profile, and an email address that could never sign
// up again: Supabase treats a second signup as a repeat and sends nothing.
//
// So this runs the farm's Delete, then removes the login. The rules are still
// the database's: delete_customer runs as the *caller*, and refuses anyone
// who isn't the farm's owner, isn't this farm's customer, or has orders on
// file. The service-role key is used only once the caller is known to own
// the farm: to check the login can be removed before anything is deleted,
// to remove it, and to put the customer back if that somehow fails — so a
// failure never leaves the half-deleted state this exists to end.
//
// The login stays, by design, when the profile does — someone another farm
// also knows (delete_customer keeps them), or who belongs to a farm.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

// Bearer tokens, not cookies, so a wildcard origin gives nothing away.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "POST only." });

  const authorization = req.headers.get("Authorization");
  if (!authorization) return reply(401, { error: "Sign in first." });

  let body: { customerId?: unknown; businessId?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "That request was not readable." });
  }
  const customerId = typeof body.customerId === "string" ? body.customerId : "";
  const businessId = Number(body.businessId);
  if (!UUID.test(customerId)) return reply(400, { error: "Which customer?" });
  if (!Number.isInteger(businessId)) return reply(400, { error: "Which farm?" });

  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  // Before anything is read with the service-role key: a non-owner learns
  // nothing here, not even whether the customer exists. delete_customer
  // checks again, and that is the check that guards the data.
  const { data: isOwner, error: ownerError } = await asCaller.rpc("is_business_owner", { bid: businessId });
  if (ownerError) return reply(401, { error: ownerError.message });
  if (isOwner !== true) return reply(403, { error: "Only the farm's owner can delete a customer." });

  // This farm's customer, as the caller sees it — so the service-role reads
  // below are only ever about someone the owner already knows.
  const { data: ids, error: idsError } = await asCaller.rpc("customer_ids_of", { p_business_id: businessId });
  if (idsError) return reply(400, { error: idsError.message });
  if (!((ids ?? []) as string[]).includes(customerId)) return reply(400, { error: "That is not one of your customers." });

  // Orders on file: delete_customer refuses, and says to archive. Let it say
  // so, in its own words, before anything else is looked at.
  const { count: orders, error: ordersError } = await asCaller
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customerId)
    .eq("business_id", businessId);
  if (ordersError) return reply(500, { error: ordersError.message });
  if ((orders ?? 0) > 0) {
    const { error } = await asCaller.rpc("delete_customer", { p_id: customerId, p_business_id: businessId });
    return reply(400, { error: error?.message ?? "They have orders on file. Archive them instead." });
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // Before deleting anything: would the login come away? Not when farm
  // records still point at it — a sale written when they confirmed a pickup
  // themselves carries their id — and then the whole delete is refused,
  // profile included, rather than leaving a login nobody can remove (081).
  // A farm member keeps their login whatever happens, so isn't asked.
  const { data: found, error: findError } = await admin.auth.admin.getUserById(customerId);
  // "No such user" is an answer (added at the gate, 026). Anything else is
  // not knowing, and going on would delete the profile and miss the login.
  if (findError && (findError as { status?: number }).status !== 404) {
    return reply(500, { error: findError.message });
  }
  const hasLogin = Boolean(found?.user);
  if (hasLogin) {
    const { data: member } = await admin.from("business_members").select("user_id").eq("user_id", customerId).limit(1);
    if (!member || member.length === 0) {
      const { data: blocker, error: blockerError } = await admin.rpc("login_still_referenced", { p_user: customerId });
      if (blockerError) return reply(500, { error: blockerError.message });
      if (blocker) {
        return reply(409, {
          error: `Their login is on the farm's records (${blocker}), so it can't be removed. Archive them instead.`,
        });
      }
    }
  }

  // What delete_customer is about to remove, so it can be put back.
  const { data: profile, error: profileError } = await admin.from("profiles").select("*").eq("id", customerId).maybeSingle();
  if (profileError) return reply(500, { error: profileError.message });
  const { data: links, error: linksError } = await admin
    .from("business_customers")
    .select("*")
    .eq("business_id", businessId)
    .eq("customer_id", customerId);
  if (linksError) return reply(500, { error: linksError.message });

  const { error: deleteError } = await asCaller.rpc("delete_customer", { p_id: customerId, p_business_id: businessId });
  if (deleteError) return reply(400, { error: deleteError.message });

  // Kept by delete_customer: known to another farm, or a member of one. Off
  // this farm's list, and their login is theirs to keep.
  const { data: still } = await admin.from("profiles").select("id").eq("id", customerId).maybeSingle();
  if (still) return reply(200, { removed: "from-farm" });

  // Added at the gate (026): there was never a login.
  if (!hasLogin) return reply(200, { removed: "profile" });

  const { error: loginError } = await admin.auth.admin.deleteUser(customerId);
  if (loginError) {
    // Checked above, so this is the unexpected case. Put them back as they
    // were, then say why.
    if (profile) await admin.from("profiles").insert(profile);
    if (links && links.length > 0) await admin.from("business_customers").insert(links);
    return reply(409, {
      error: `Their login couldn't be removed (${loginError.message}), so nothing was deleted. Archive them instead.`,
    });
  }

  return reply(200, { removed: "login" });
});
