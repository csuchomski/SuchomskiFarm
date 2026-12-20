// notify-order — an order placed: the farm's owner is told, and the customer
// gets a confirmation.
//
// The shop calls this straight after reserve_product succeeds, with the new
// order's id. The caller must be able to see that order — its customer, or
// an owner of the farm — which is checked by reading it as the caller, under
// the same row-level security the shop reads by. Nothing else is trusted
// from the request.
//
//   placed by the customer  → the owner is emailed, and the customer
//   placed by the owner     → the customer only ("Reserve for someone"; the
//                             owner knows — they just did it)
//
// Each email is claimed first (orders.owner_notified_at,
// customer_notified_at — 093), atomically, so two calls for one order can't
// both send. A failed send releases its claim. Every outcome is logged.
//
// Addresses the caller can't read — the owner's, for a customer; the
// customer's, sometimes, for an owner — are read with the service-role key,
// here on the server only, and only for this order once the caller is shown
// to be party to it. Best-effort: the order stands whether or not either
// email sends. Sending uses RESEND_API_KEY, as the other store functions do.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

/** Where Grazerbook's own pages are: the owner sees the order there. */
const GRAZERBOOK = "https://grazerbook.com/";

/**
 * Farms with an address to send from: a domain verified with Resend, and
 * the farm's own store for the customer to go back to. Mirrors SENDERS in
 * decide-store-access.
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

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** What a customer typed, made safe for a subject line. */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/** A display name for a From line: no quotes or angle brackets to break it. */
const fromName = (s: string) => s.replace(/["<>\r\n]/g, "").trim() || "The farm";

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

const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** 1, 1.5, 0.25 — no trailing zeros off a numeric column. */
const qty = (n: number) => String(Math.round(n * 1000) / 1000);

const money = (n: number) => `$${n.toFixed(2)}`;

/** "Cash, Venmo or Check" */
const orList = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} or ${xs[xs.length - 1]}`;

const page = (inner: string) => `<!doctype html>
<html lang="en"><body style="margin:0;padding:24px;background:#F6EFDF;font-family:Georgia,serif;color:#2B2118">
<div style="max-width:520px;margin:0 auto;background:#FFFDF8;border:1px solid #E6DCC6;padding:32px">
${inner}
</div>
</body></html>`;

const button = (href: string, label: string) =>
  `<p style="margin:0 0 24px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#1E3A5F;color:#FFFDF8;text-decoration:none;padding:12px 20px;font-family:Arial,sans-serif;font-size:15px">${escapeHtml(label)}</a></p>`;

interface Order {
  id: number;
  what: string; // "1 gallon of Milk"
  total: number | null;
}

function ownerEmail(farm: string, who: string, contact: string[], order: Order) {
  const subject = `New order: ${oneLine(who)} reserved ${order.what}`;
  const amount = order.total === null ? "" : ` (${money(order.total)})`;
  // Opens this order's details on Orders (094).
  const link = `${GRAZERBOOK}#/store/orders?order=${order.id}`;
  const text = [
    `${who} reserved ${order.what}${amount} in ${farm}'s store. Order #${order.id}.`,
    ...(contact.length ? ["", ...contact] : []),
    "",
    `See it in Grazerbook: ${link}`,
  ].join("\n");
  const html = page(`<p style="font-size:16px;line-height:1.5;margin:0 0 16px"><strong>${escapeHtml(who)}</strong> reserved ${escapeHtml(order.what)}${escapeHtml(amount)} in ${escapeHtml(farm)}'s store. Order #${order.id}.</p>
${contact.length ? `<p style="font-size:15px;line-height:1.6;margin:0 0 24px;color:#4A3F35">${contact.map(escapeHtml).join("<br>")}</p>` : ""}
${button(link, "See it in Grazerbook")}`);
  return { subject, text, html };
}

function customerEmail(
  farm: string,
  firstName: string,
  order: Order,
  placedByFarm: boolean,
  pay: { methods: string[]; links: { label: string; link: string }[] },
  store: string,
) {
  const hello = firstName ? `Hi ${firstName},` : "Hi,";
  const set = placedByFarm
    ? `${farm} has set aside ${order.what} for you.`
    : `Thanks for your order. We've set aside ${order.what} for you.`;
  const due =
    order.total === null
      ? "Pay when you pick it up."
      : `${money(order.total)}, paid when you pick it up${pay.methods.length ? ` — ${orList(pay.methods)}` : ""}.`;
  const subject = `Order confirmed: ${order.what} from ${farm}`;
  const text = [
    hello,
    "",
    set,
    `Order #${order.id} · ${due}`,
    ...pay.links.map((p) => `Paying by ${p.label}? ${p.link}`),
    "",
    `To see or change your order, visit the store: ${store}`,
    "",
    `— ${farm}`,
  ].join("\n");
  const html = page(`<p style="font-size:16px;margin:0 0 16px">${escapeHtml(hello)}</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 8px">${escapeHtml(set)}</p>
<p style="font-size:15px;line-height:1.5;margin:0 0 16px;color:#4A3F35">Order #${order.id} · ${escapeHtml(due)}</p>
${pay.links
  .map(
    (p) =>
      `<p style="font-size:15px;line-height:1.5;margin:0 0 16px">Paying by ${escapeHtml(p.label)}? <a href="${escapeHtml(p.link)}" style="color:#1E3A5F">${escapeHtml(p.link.replace(/^https:\/\//, ""))}</a></p>`,
  )
  .join("\n")}
${button(store, "See your order")}
<p style="font-size:14px;color:#6B5E50;margin:0">— ${escapeHtml(farm)}</p>`);
  return { subject, text, html };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "POST only." });

  const authorization = req.headers.get("Authorization");
  if (!authorization) return reply(401, { error: "Sign in first." });

  let body: { orderId?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "That request was not readable." });
  }
  const orderId = Number(body.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) return reply(400, { error: "Which order?" });

  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: who, error: whoError } = await asCaller.auth.getUser();
  if (whoError || !who?.user) return reply(401, { error: "Sign in first." });
  const me = who.user.id;

  // Read as the caller: their own order, or their farm's. Anything else
  // comes back empty.
  const { data: order } = await asCaller
    .from("orders")
    .select("id, customer_id, product_id, quantity, status, business_id")
    .eq("id", orderId)
    .maybeSingle();
  if (!order) return reply(404, { error: "That order isn't yours to send about." });

  const businessId = Number(order.business_id);
  const placedByFarm = order.customer_id !== me;
  const log = (what: string) => console.log(`order ${orderId} (farm ${businessId}): ${what}`);
  const done = (owner: boolean, customer: boolean) => reply(200, { owner, customer });

  if (order.status !== "reserved") {
    log(`skipped, status is ${order.status}`);
    return done(false, false);
  }
  const sender = SENDERS[businessId];
  if (!sender) {
    log("skipped, no address to send from for this farm");
    return done(false, false);
  }
  if (!RESEND_API_KEY) {
    log("skipped, RESEND_API_KEY secret is not set");
    return done(false, false);
  }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  const [{ data: product }, { data: farmRow }, { data: customer }, { data: methods }] = await Promise.all([
    admin.from("products").select("name, unit, price").eq("id", order.product_id).maybeSingle(),
    admin.from("businesses").select("name").eq("id", businessId).maybeSingle(),
    admin.from("profiles").select("first_name, last_name, email, phone").eq("id", order.customer_id).maybeSingle(),
    admin.from("payment_methods").select("label, pay_link, active, sort_order").eq("business_id", businessId).order("sort_order"),
  ]);

  const farm = typeof farmRow?.name === "string" && farmRow.name.trim() ? farmRow.name.trim() : "The farm";
  const quantity = Number(order.quantity);
  const unit = typeof product?.unit === "string" ? product.unit.trim() : "";
  const name = typeof product?.name === "string" && product.name.trim() ? product.name.trim() : "your order";
  const price = product?.price === null || product?.price === undefined ? null : Number(product.price);
  const details: Order = {
    id: orderId,
    what: `${qty(quantity)} ${unit} of ${name}`.replace(/\s+/g, " "),
    total: price === null || !Number.isFinite(price) ? null : Math.round(price * quantity * 100) / 100,
  };
  const active = ((methods ?? []) as { label: string; pay_link: string | null; active: boolean }[]).filter((m) => m.active);
  const pay = {
    methods: [...new Set(active.map((m) => m.label))],
    // Only https links: the database holds no other kind (089), and these
    // become links in an email.
    links: active
      .filter((m) => typeof m.pay_link === "string" && /^https:\/\/\S+$/.test(m.pay_link))
      .map((m) => ({ label: m.label, link: m.pay_link as string })),
  };

  const send = async (to: string[], fromLabel: string, message: { subject: string; text: string; html: string }) => {
    const sent = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${fromName(fromLabel)} <${sender.from}>`, to, subject: message.subject, text: message.text, html: message.html }),
    });
    if (!sent.ok) console.error("resend", sent.status, (await sent.text().catch(() => "")).slice(0, 300));
    return sent.ok;
  };

  /** Claim one stamp: true only for the call that set it. */
  const claim = async (column: "owner_notified_at" | "customer_notified_at") => {
    const { data, error } = await admin
      .from("orders")
      .update({ [column]: new Date().toISOString() })
      .eq("id", orderId)
      .is(column, null)
      .select("id");
    if (error) log(`couldn't claim ${column}: ${error.message}`);
    return !error && (data ?? []).length > 0;
  };
  const release = (column: "owner_notified_at" | "customer_notified_at") =>
    admin.from("orders").update({ [column]: null }).eq("id", orderId);

  const customerName =
    [customer?.first_name, customer?.last_name].filter((s) => typeof s === "string" && s.trim()).join(" ").trim();
  const customerEmailAddress = typeof customer?.email === "string" ? customer.email.trim() : "";

  // ── the owner ──
  let ownerSent = false;
  if (placedByFarm) {
    log("owner email skipped, the owner placed it");
  } else if (await claim("owner_notified_at")) {
    try {
      const { data: owners } = await admin
        .from("business_members")
        .select("user_id")
        .eq("business_id", businessId)
        .eq("role", "owner");
      const ownerIds = ((owners ?? []) as { user_id: string }[]).map((o) => o.user_id);
      const { data: ownerProfiles } = ownerIds.length
        ? await admin.from("profiles").select("email").in("id", ownerIds)
        : { data: [] };
      const to = [
        ...new Set(((ownerProfiles ?? []) as { email: string | null }[]).map((p) => (p.email ?? "").trim()).filter(isEmail)),
      ];
      if (to.length === 0) {
        log("owner email skipped, no owner has an email address");
        await release("owner_notified_at");
      } else {
        const phone = typeof customer?.phone === "string" ? formatPhone(customer.phone) : "";
        ownerSent = await send(
          to,
          "Grazerbook",
          ownerEmail(farm, customerName || customerEmailAddress || "A customer", [customerEmailAddress, phone].filter(Boolean), details),
        );
        if (ownerSent) log(`owner email sent to ${to.length} owner(s)`);
        else await release("owner_notified_at");
      }
    } catch (err) {
      console.error("owner email", err);
      await release("owner_notified_at");
    }
  } else {
    log("owner email skipped, already sent");
  }

  // ── the customer ──
  let customerSent = false;
  if (!isEmail(customerEmailAddress)) {
    log("confirmation skipped, the customer has no email address");
  } else if (await claim("customer_notified_at")) {
    try {
      const first = typeof customer?.first_name === "string" ? customer.first_name.trim() : "";
      customerSent = await send(
        [customerEmailAddress],
        farm,
        customerEmail(farm, first, details, placedByFarm, pay, sender.store),
      );
      if (customerSent) log("confirmation sent to the customer");
      else await release("customer_notified_at");
    } catch (err) {
      console.error("confirmation", err);
      await release("customer_notified_at");
    }
  } else {
    log("confirmation skipped, already sent");
  }

  return done(ownerSent, customerSent);
});
