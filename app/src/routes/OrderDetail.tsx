import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button, Pill } from "../components/ui";
import { customerName, customerShort, expectedValue, type Customer, type RealOrder } from "../lib/orders";
import { dayLabel, fetchOrderDraws, orderTimeline, stamp } from "../lib/order-detail";
import { formatPhone, telHref } from "../lib/phone";
import type { ProductWithInventory } from "../lib/store-data";
import type { Schedule } from "../lib/schedules";
import type { Person } from "../lib/farm-people";

/**
 * One order, opened from Orders: what happened to it and who did it, who the
 * customer is and how to reach them, what it cost, where the milk came from,
 * and what can still be done with it.
 *
 * A panel over the page rather than a page of its own, so closing it leaves
 * the list where it was. Its address carries ?order=, so the order email
 * can open it directly.
 */
export function OrderDetail({
  order,
  customer,
  product,
  schedule,
  me,
  people,
  busy,
  undo,
  onClose,
  onPickUp,
  onCancel,
  onStartUndo,
}: {
  order: RealOrder;
  customer: Customer | undefined;
  product: ProductWithInventory | undefined;
  schedule: Schedule | undefined;
  me: string | null;
  people: Person[];
  busy: boolean;
  /** The "are you sure" for undoing the pickup, while it's open. */
  undo: ReactNode | null;
  onClose: () => void;
  onPickUp: () => void;
  onCancel: () => void;
  onStartUndo: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const [draws, setDraws] = useState<{ produced_date: string; quantity: number }[] | null>(null);

  useEffect(() => {
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const picked = order.status === "completed";
  useEffect(() => {
    let live = true;
    setDraws(null);
    if (!picked) return;
    fetchOrderDraws(order.id)
      .then((d) => live && setDraws(d))
      .catch(() => live && setDraws([]));
    return () => {
      live = false;
    };
  }, [order.id, picked]);

  const short = customerShort(customer);
  const unit = product?.unit ?? "";
  const timeline = orderTimeline(order, { me, customer: short, people, unit });
  const what = `${order.quantity} ${unit} of ${product?.name ?? "the order"}`.replace(/\s+/g, " ");
  const total =
    order.total_cost !== null && order.total_cost !== undefined
      ? `$${Number(order.total_cost).toFixed(2)}`
      : order.status === "reserved"
        ? (() => {
            const v = expectedValue(order, product?.price);
            return v === null ? null : `about $${v.toFixed(2)} at today's price`;
          })()
        : null;
  const phone = customer?.phone ? formatPhone(customer.phone) : "";

  return (
    <div className="order-sheet__backdrop" onClick={onClose}>
      <div
        className="order-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-sheet-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="order-sheet__head">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">
              Order #{order.id}{" "}
              <Pill variant={order.status === "completed" ? "outline-green" : "outline"}>{order.status}</Pill>
            </div>
            <h2 id="order-sheet-title" className="serif order-sheet__title">
              {customerName(customer)}
            </h2>
            <p className="order-sheet__what">
              {what}
              {total ? ` · ${total}` : ""}
            </p>
          </div>
          <button ref={close} type="button" className="link-button mono" onClick={onClose}>
            close
          </button>
        </div>

        <section className="order-sheet__section">
          <div className="eyebrow">What happened</div>
          <ol className="order-timeline">
            {timeline.map((t) => (
              <li key={t.key}>
                <span className="mono order-timeline__when">{stamp(t.at)}</span>
                <span>
                  {t.what}
                  {t.detail && <span className="order-timeline__detail">{t.detail}</span>}
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="order-sheet__section">
          <div className="eyebrow">Customer</div>
          <p className="order-sheet__lines">
            {customer ? <Link to={`/store/customers/${customer.id}`}>{customerName(customer)}</Link> : "Unknown customer"}
            {customer?.email && (
              <>
                <br />
                <a href={`mailto:${customer.email}`}>{customer.email}</a>
              </>
            )}
            {phone && (
              <>
                <br />
                <a href={telHref(customer?.phone)}>{phone}</a>
              </>
            )}
          </p>
        </section>

        {schedule && (
          <section className="order-sheet__section">
            <div className="eyebrow">Weekly order</div>
            <p className="order-sheet__lines">
              {`Counted as ${short}'s weekly pickup (${schedule.quantity} ${unit} every ${schedule.day}${
                schedule.own_jars ? ", their own jars" : ""
              })${order.fulfilled_week ? ` for ${dayLabel(order.fulfilled_week)}` : ""}.`}
            </p>
          </section>
        )}

        <section className="order-sheet__section">
          <div className="eyebrow">Where the {(product?.name ?? "stock").toLowerCase()} came from</div>
          <p className="order-sheet__lines">
            {!picked
              ? order.status === "reserved"
                ? "Held from what's on the shelf. Which days it comes from is recorded when it's picked up."
                : "Nothing was taken from stock."
              : draws === null
                ? "Loading…"
                : draws.length > 0
                  ? draws.map((d) => `${Math.round(d.quantity * 1000) / 1000} ${unit} from ${dayLabel(d.produced_date)}`).join(" · ")
                  : order.added_from
                    ? `${dayLabel(order.added_from)}${
                        order.added_to && order.added_to !== order.added_from ? ` to ${dayLabel(order.added_to)}` : ""
                      } — how much from each day wasn't recorded for pickups before Dec 20.`
                    : "Not recorded."}
          </p>
        </section>

        <div className="order-sheet__actions">
          {order.status === "reserved" && (
            <>
              <Button variant="filled" size="sm" disabled={busy} onClick={onPickUp}>
                Mark picked up
              </Button>
              <Button size="sm" disabled={busy} onClick={onCancel}>
                Cancel order
              </Button>
            </>
          )}
          {picked &&
            (undo ?? (
              <Button size="sm" disabled={busy} onClick={onStartUndo}>
                Undo pickup…
              </Button>
            ))}
        </div>
      </div>
    </div>
  );
}
