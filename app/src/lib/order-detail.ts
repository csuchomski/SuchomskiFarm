import { isWalkUpWeekly, type RealOrder } from "./orders";
import { supabase } from "./supabase";

/**
 * One order, in detail: what happened to it and who did it.
 *
 * Who did each step is on the order since 094 (placed_by, picked_up_by,
 * cancelled_by — stamped from whoever was signed in). Older orders carry
 * what the store's activity log could prove, and an empty field is said as
 * "not recorded" rather than guessed.
 */

/** Which produced dates a pickup drew from, and how much of each (092). */
export async function fetchOrderDraws(orderId: number): Promise<{ produced_date: string; quantity: number }[]> {
  const { data, error } = await supabase
    .from("order_draws")
    .select("produced_date, quantity")
    .eq("order_id", orderId)
    .order("produced_date");
  if (error) throw new Error(`order_draws: ${error.message}`);
  return ((data ?? []) as { produced_date: string; quantity: number | string }[]).map((d) => ({
    produced_date: d.produced_date,
    quantity: Number(d.quantity),
  }));
}

export interface People {
  /** The signed-in user. */
  me: string | null;
  /** The order's customer, as the page names them: "Joe". */
  customer: string;
  /** The farm's members, for anyone else. */
  people: { userId: string; name: string | null }[];
}

/** Who did something to an order, in words: "you", "Joe", "Thomas". Null: not recorded. */
export function actorName(id: string | null | undefined, o: Pick<RealOrder, "customer_id">, ctx: People): string | null {
  if (!id) return null;
  if (id === ctx.me) return "you";
  if (id === o.customer_id) return ctx.customer;
  const person = ctx.people.find((p) => p.userId === id);
  return person?.name ?? "someone no longer on the farm";
}

export interface TimelineEntry {
  key: string;
  at: string;
  /** "Placed by Joe, in the shop" */
  what: string;
  /** "1 gallon · Paid $10.00 Venmo" */
  detail?: string;
}

/**
 * What happened to an order, oldest first: placed, the order emails, picked
 * up, cancelled — each with who did it, where that's recorded.
 */
export function orderTimeline(o: RealOrder, ctx: People & { unit: string }): TimelineEntry[] {
  const by = (id: string | null | undefined) => actorName(id, o, ctx);
  const entries: TimelineEntry[] = [];
  const walkUp = isWalkUpWeekly(o);

  // A weekly pickup with no reservation was placed and picked up at once:
  // one step, said once, under picked up.
  if (o.reserved_date && !walkUp) {
    const who = by(o.placed_by);
    entries.push({
      key: "placed",
      at: o.reserved_date,
      what:
        who === null
          ? "Placed — who placed it isn't recorded"
          : o.placed_by === o.customer_id
            ? `Placed by ${who}, in the shop`
            : `Placed by ${who} for ${ctx.customer}`,
    });
  }
  if (o.changed_at && o.original_quantity !== null && o.original_quantity !== undefined) {
    const who = by(o.changed_by);
    const from = `${Number(o.original_quantity)} ${ctx.unit}`.trim();
    const to = `${Number(o.quantity)} ${ctx.unit}`.trim();
    // While it waits, its quantity is what it was changed to. After a pickup
    // it's what was collected, which may be less — so only "from" is known.
    entries.push({
      key: "changed",
      at: o.changed_at,
      what:
        o.status === "reserved"
          ? `Changed from ${from} to ${to}${who === null ? "" : ` by ${who}`}`
          : `Changed${who === null ? "" : ` by ${who}`} — first reserved as ${from}`,
    });
  }
  if (o.owner_notified_at) {
    entries.push({ key: "owner-email", at: o.owner_notified_at, what: "Order email sent to the farm" });
  }
  if (o.customer_notified_at) {
    entries.push({ key: "customer-email", at: o.customer_notified_at, what: `Confirmation emailed to ${ctx.customer}` });
  }
  if (o.picked_up_date) {
    const who = by(o.picked_up_by);
    const paid =
      o.amount_paid !== null && Number(o.amount_paid) > 0
        ? `Paid $${Number(o.amount_paid).toFixed(2)}${o.payment_method ? ` ${o.payment_method}` : ""}`
        : "Nothing recorded as paid";
    entries.push({
      key: "picked-up",
      at: o.picked_up_date,
      what: `${walkUp ? "Handed over as a weekly pickup, with no reservation" : "Picked up"}${
        who === null ? " — who marked it isn't recorded" : `, marked by ${who}`
      }`,
      detail: `${`${o.quantity} ${ctx.unit}`.trim()} · ${paid}`,
    });
  }
  if (o.cancelled_date) {
    const who = by(o.cancelled_by);
    entries.push({
      key: "cancelled",
      at: o.cancelled_date,
      what: who === null ? "Cancelled — who cancelled it isn't recorded" : `Cancelled by ${who}`,
    });
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at));
}

/** "Sun, Dec 20, 10:35 AM" — the farm's clock, which is the browser's. */
export const stamp = (iso: string): string =>
  new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** "Sun, Dec 6" for a produced date, read as a local day, not UTC midnight. */
export const dayLabel = (isoDate: string): string => {
  const [y, m, d] = isoDate.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
};
