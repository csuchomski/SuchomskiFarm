// decide-store-access — the farm approves or declines a store account, and
// an approved customer is told by email.
//
// The decision is the database's: decide_store_access (082) runs as the
// *caller*, so only the farm's owner can make it. Everything this reads —
// where the customer stood, their name and email, the farm's name — is read
// as the caller too, through the same policies the Customers page uses. No
// service-role key is involved.
//
// The one secret is RESEND_API_KEY (an Edge Function secret, never in the
// frontend), for Resend's email API. Supabase's own SMTP settings only send
// its sign-up and password emails; an email the app chooses to send needs
// its own sender, and this is it.
//
// An email goes only when someone becomes approved here — not when an
// approval is repeated, not on a decline, and never for the customers 082
// carried over. The approval stands whether or not the email goes; the
// reply says which, so the page can tell the farmer.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

/**
 * Farms whose approval emails can go out: an address on a domain verified
 * with Resend, and the store to send people to. Mirrors STORE_SITES in
 * app/src/lib/store-sites.ts — a farm without its own domain has nothing to
 * send from yet, so it approves without an email.
 */
const SENDERS: Readonly<Record<number, { from: string; store: string }>> = {
  5: { from: "store@suchomskifarm.com", store: "https://suchomskifarm.com/store/" },
};

// Bearer tokens, not cookies, so a wildcard origin gives nothing away.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** A display name for a From line: no quotes or angle brackets to break it. */
const fromName = (s: string) => s.replace(/["<>\r\n]/g, "").trim() || "The farm";

function approvalEmail(farm: string, firstName: string, store: string) {
  const hello = firstName ? `Hi ${firstName},` : "Hi,";
  const text = [
    hello,
    "",
    `${farm} has approved your account. The store is open to you now: you can reserve what's fresh and set up a weekly pickup.`,
    "",
    `Visit the store: ${store}`,
    "",
    `— ${farm}`,
  ].join("\n");
  const html = `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#F6EFDF;font-family:Georgia,serif;color:#2B2118">
<div style="max-width:520px;margin:0 auto;background:#FFFDF8;border:1px solid #E6DCC6;padding:32px">
<p style="font-size:16px;margin:0 0 16px">${escapeHtml(hello)}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 24px">${escapeHtml(farm)} has approved your account. The store is open to you now: you can reserve what's fresh and set up a weekly pickup.</p>
<p style="margin:0 0 24px"><a href="${escapeHtml(store)}" style="display:inline-block;background:#1E3A5F;color:#FFFDF8;text-decoration:none;padding:12px 20px;font-family:Arial,sans-serif;font-size:15px">Visit the store</a></p>
<p style="font-size:14px;color:#6B5E50;margin:0">— ${escapeHtml(farm)}</p>
</div>
</body></html>`;
  return { subject: `You're approved at ${farm}'s store`, text, html };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "POST only." });

  const authorization = req.headers.get("Authorization");
  if (!authorization) return reply(401, { error: "Sign in first." });

  let body: { businessId?: unknown; customerId?: unknown; status?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "That request was not readable." });
  }
  const businessId = Number(body.businessId);
  const customerId = typeof body.customerId === "string" ? body.customerId : "";
  const status = body.status;
  if (!Number.isInteger(businessId)) return reply(400, { error: "Which farm?" });
  if (!UUID.test(customerId)) return reply(400, { error: "Which customer?" });
  if (status !== "approved" && status !== "declined") return reply(400, { error: "Approve or decline?" });

  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });

  // Where they stood before, as the owner sees it — so a repeat approval
  // doesn't email twice. Nothing comes back for a non-owner; the decision
  // below refuses them anyway.
  const { data: before } = await asCaller
    .from("store_access")
    .select("status")
    .eq("business_id", businessId)
    .eq("customer_id", customerId)
    .maybeSingle();

  const { error: decideError } = await asCaller.rpc("decide_store_access", {
    p_business_id: businessId,
    p_customer_id: customerId,
    p_status: status,
  });
  if (decideError) return reply(400, { error: decideError.message });

  if (status !== "approved" || before?.status === "approved") return reply(200, { status, emailed: false });

  const sender = SENDERS[businessId];
  if (!sender) {
    console.log(`approval email for farm ${businessId}: skipped, no address to send from`);
    return reply(200, { status, emailed: false, emailNote: "This farm has no address to send email from yet." });
  }
  if (!RESEND_API_KEY) {
    console.log(`approval email for farm ${businessId}: skipped, RESEND_API_KEY secret is not set`);
    return reply(200, { status, emailed: false, emailNote: "Email isn't set up yet." });
  }

  const [{ data: person }, { data: farmRow }] = await Promise.all([
    asCaller.from("profiles").select("first_name, email").eq("id", customerId).maybeSingle(),
    asCaller.from("businesses").select("name").eq("id", businessId).maybeSingle(),
  ]);
  const to = typeof person?.email === "string" ? person.email.trim() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return reply(200, { status, emailed: false, emailNote: "They have no email address on file." });
  }
  const farm = typeof farmRow?.name === "string" && farmRow.name.trim() ? farmRow.name.trim() : "The farm";
  const firstName = typeof person?.first_name === "string" ? person.first_name.trim() : "";
  const message = approvalEmail(farm, firstName, sender.store);

  try {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: `${fromName(farm)} <${sender.from}>`,
        to: [to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
    });
    if (!sent.ok) {
      const detail = await sent.text().catch(() => "");
      console.error("resend", sent.status, detail.slice(0, 300));
      return reply(200, { status, emailed: false, emailNote: `The email didn't send (${sent.status}).` });
    }
  } catch (err) {
    console.error("resend", err);
    return reply(200, { status, emailed: false, emailNote: "The email didn't send." });
  }

  console.log(`approval email for farm ${businessId}: sent`);
  return reply(200, { status, emailed: true });
});
