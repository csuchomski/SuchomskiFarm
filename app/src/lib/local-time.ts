/**
 * Every calendar day and wall-clock time in the app is the farm's: Central
 * time, America/Chicago — not UTC, and not whatever zone the phone or laptop
 * reading it happens to be set to. A record entered while travelling still
 * belongs to the day it was on at the farm.
 */
export const FARM_TIME_ZONE = "America/Chicago";

const pad = (n: number) => String(n).padStart(2, "0");

const partsFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: FARM_TIME_ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

/** The farm's wall clock at an instant, read off field by field. */
function farmParts(d: Date) {
  const get = (type: string) =>
    Number(partsFormat.formatToParts(d).find((p) => p.type === type)?.value ?? NaN);
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour") % 24,
    minute: get("minute"),
    second: get("second"),
  };
}

/**
 * Between an instant and what a `datetime-local` input shows.
 *
 * The record stores instants in UTC; the farmer reads a clock on the wall. A
 * move logged at half seven on an August morning has to come back into the
 * form as 07:30, not 12:30, or every correction silently shifts the record by
 * the offset — and the boundary either side of it with it.
 *
 * `toLocalInput` cannot use `toISOString()`, which converts to UTC first. The
 * parts have to be read off in local time and assembled by hand.
 */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = farmParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * The calendar day an instant falls on, where the farmer is standing.
 *
 * `iso.slice(0, 10)` looks like this and is not: it reads the *UTC* day off
 * the front of the stored string, so a move logged at ten past eight on a
 * summer evening in Wisconsin — five hours behind UTC — is filed under
 * tomorrow. The payment record printed a move made on the 17th as the 18th,
 * and two moves made on the same day landed on two different dates.
 *
 * Same construction as `toLocalInput` and for the same reason: the parts have
 * to be read off in local time and assembled, never routed through
 * `toISOString()`.
 */
export function localDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = farmParts(d);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

/** Today, as the farm's calendar has it. */
export const todayLocal = (): string => localDay(new Date().toISOString());

/**
 * Back the other way: a farm wall-clock time, as a `datetime-local` input
 * hands it over, to the instant it names. Guards against a half-typed date,
 * which the input will hand over while someone is still typing it.
 *
 * The browser would read a zone-less string in its own zone, so the farm's
 * offset is worked out instead: guess the instant as if the clock were UTC,
 * see how far the farm's clock is from that, and correct — twice, so a time
 * near a daylight-saving change lands on the right side of it.
 */
export function fromLocalInput(value: string): string | null {
  if (value.trim() === "") return null;
  const m = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const [y, mo, da, h, mi, se] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number);
  const wanted = Date.UTC(y, mo - 1, da, h, mi, se);
  if (Number.isNaN(wanted)) return null;
  let t = wanted;
  for (let i = 0; i < 2; i++) {
    const p = farmParts(new Date(t));
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    t += wanted - shown;
  }
  return new Date(t).toISOString();
}
