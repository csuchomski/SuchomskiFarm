// request-store-access — a new customer joins a farm's queue, and the farm's
// owner gets an email saying someone is waiting for approval.
//
// The request is the database's: request_store_access (082) runs as the
// *caller*, the customer, exactly as the shop called it before. Only after it
// succeeds, and only while they're waiting (pending), does this email the
// farm's owners — once per customer per farm: the email is claimed first
// (store_access.owner_notified_at, 083), atomically, so two requests at the
// same moment can't both send. A failed send releases the claim.
//
// Every outcome is logged (sent, or skipped and why), so a missing email can
// be traced from the function's logs.
//
// A customer can't read the owner's address — rightly — so that one lookup
// uses the service-role key, here on the server only: the owners of THIS
// farm, which the customer has just asked to join. Their own name, email and
// phone are read as themselves.
//
// The email is best-effort. The customer is in the queue whether or not it
// sends, and the in-app alert (access_requested) is there either way. Sending
// uses RESEND_API_KEY, the same function secret as decide-store-access.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

/** Where Grazerbook's own pages are: the owner reviews the request there. */
const GRAZERBOOK = "https://grazerbook.com/";

/**
 * Farms with an address to send from: a domain verified with Resend.
 * Mirrors SENDERS in decide-store-access.
 */
const SENDERS: Readonly<Record<number, { from: string }>> = {
  5: { from: "store@suchomskifarm.com" },
};

// Bearer tokens, not cookies, so a wildcard origin gives nothing away.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/**
 * A phone number shown one way however it was typed: (414) 698-8390. Not a
 * US number? As typed. Mirrors formatPhone in the app's lib/phone.ts.
 */
function formatPhone(raw: string): string {
  const typed = raw.trim();
  if (typed === "") return "";
  const ext = typed.match(/\s*(?:x|ext\.?|extension)\s*(\d+)\s*$/i);
  const main = ext ? typed.slice(0, ext.index) : typed;
  if (/[^\d\s().+\-]/.test(main)) return typed;
  let digits = main.replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return typed;
  const pretty = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  return ext ? `${pretty} ext. ${ext[1]}` : pretty;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** What a customer typed, made safe for a subject line. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function signupEmail(farm: string, who: string, contact: string[], review: string) {
  const subject = `New store sign-up: ${oneLine(who)} needs your approval`;
  const text = [
    `${who} signed up for ${farm}'s store and is waiting for you to approve them.`,
    ...(contact.length ? ["", ...contact] : []),
    "",
    `Review them in Grazerbook: ${review}`,
    "",
    "They can't reserve or start a weekly pickup until you approve them.",
  ].join("\n");
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#F6EFDF;font-family:Georgia,serif;color:#2B2118">
<div style="max-width:520px;margin:0 auto;background:#FFFDF8;border:1px solid #E6DCC6;padding:32px">
<p style="font-size:16px;line-height:1.5;margin:0 0 16px"><strong>${escapeHtml(who)}</strong> signed up for ${escapeHtml(farm)}'s store and is waiting for you to approve them.</p>
${contact.length ? `<p style="font-size:15px;line-height:1.6;margin:0 0 24px;color:#4A3F35">${contact.map(escapeHtml).join("<br>")}</p>` : ""}
<p style="margin:0 0 24px"><a href="${escapeHtml(review)}" style="display:inline-block;background:#1E3A5F;color:#FFFDF8;text-decoration:none;padding:12px 20px;font-family:Arial,sans-serif;font-size:15px">Review in Grazerbook</a></p>
<p style="font-size:14px;color:#6B5E50;margin:0">They can't reserve or start a weekly pickup until you approve them.</p>
</div>
</body></html>`;
  return { subject, text, html };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "POST only." });

  const authorization = req.headers.get("Authorization");
  if (!authorization) return reply(401, { error: "Sign in first." });

  let body: { businessId?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "That request was not readable." });
  }
  const businessId = Number(body.businessId);
  if (!Number.isInteger(businessId)) return reply(400, { error: "Which farm?" });

  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  const { data: who, error: whoError } = await asCaller.auth.getUser();
  if (whoError || !who?.user) return reply(401, { error: "Sign in first." });
  const me = who.user.id;

  const { data: status, error: askError } = await asCaller.rpc("request_store_access", { p_business_id: businessId });
  if (askError) return reply(400, { error: askError.message });

  const skip = (why: string) => {
    console.log(`signup notice for farm ${businessId}: skipped, ${why}`);
    return reply(200, { status, notified: false });
  };
  if (status !== "pending") return skip(`status is ${status}`);

  const sender = SENDERS[businessId];
  if (!sender) return skip("no address to send from for this farm");
  if (!RESEND_API_KEY) return skip("RESEND_API_KEY secret is not set");

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  // Claim it: only the request that sets owner_notified_at sends.
  const { data: claimed, error: claimError } = await admin
    .from("store_access")
    .update({ owner_notified_at: new Date().toISOString() })
    .eq("business_id", businessId)
    .eq("customer_id", me)
    .is("owner_notified_at", null)
    .select("customer_id");
  if (claimError) return skip(`couldn't claim the notice: ${claimError.message}`);
  if (!claimed || claimed.length === 0) return skip("already told the owner");
  const release = () =>
    admin.from("store_access").update({ owner_notified_at: null }).eq("business_id", businessId).eq("customer_id", me);

  try {
    const [{ data: owners }, { data: farmRow }, { data: profile }] = await Promise.all([
      admin.from("business_members").select("user_id").eq("business_id", businessId).eq("role", "owner"),
      admin.from("businesses").select("name").eq("id", businessId).maybeSingle(),
      asCaller.from("profiles").select("first_name, last_name, email, phone").eq("id", me).maybeSingle(),
    ]);
    const ownerIds = ((owners ?? []) as { user_id: string }[]).map((o) => o.user_id);
    if (ownerIds.length === 0) {
      await release();
      return skip("the farm has no owner");
    }
    const { data: ownerProfiles } = await admin.from("profiles").select("email").in("id", ownerIds);
    const to = [
      ...new Set(
        ((ownerProfiles ?? []) as { email: string | null }[])
          .map((p) => (p.email ?? "").trim())
          .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
      ),
    ];
    if (to.length === 0) {
      await release();
      return skip("no owner has an email address");
    }

    const farm = typeof farmRow?.name === "string" && farmRow.name.trim() ? farmRow.name.trim() : "Your farm";
    const name = [profile?.first_name, profile?.last_name].filter((s) => typeof s === "string" && s.trim()).join(" ").trim();
    const email = (typeof profile?.email === "string" && profile.email.trim()) || who.user.email || "";
    const phone = typeof profile?.phone === "string" ? formatPhone(profile.phone) : "";
    const message = signupEmail(
      farm,
      name || email || "Someone",
      [email, phone].filter(Boolean),
      `${GRAZERBOOK}#/store/customers/${me}`,
    );

    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `Grazerbook <${sender.from}>`, to, subject: message.subject, text: message.text, html: message.html }),
    });
    if (!sent.ok) {
      console.error("resend", sent.status, (await sent.text().catch(() => "")).slice(0, 300));
      await release();
      return reply(200, { status, notified: false });
    }
    console.log(`signup notice for farm ${businessId}: sent to ${to.length} owner(s)`);
  } catch (err) {
    console.error("notify", err);
    await release();
    return reply(200, { status, notified: false });
  }

  return reply(200, { status, notified: true });
});
