/**
 * Time in the planner is local *wall time*, encoded as a millisecond number
 * (the UTC epoch of the same clock reading). That is how the scripts compute:
 * Python adds timedeltas to aware datetimes as wall time and compares two
 * datetimes of the same zone by wall time. Working the same way keeps the port
 * identical to them, DST days included. Convert at the edges only:
 * vlrggapi instants come in with `toWall`, steps go out with `toInstant`.
 */

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Instant (epoch ms) → wall time in `tz`. */
export function toWall(instant: number, tz: string): number {
  const p = Object.fromEntries(formatter(tz).formatToParts(instant).map((x) => [x.type, x.value]));
  const wall = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return wall + (instant % 1000 + 1000) % 1000;
}

/**
 * Wall time → instant. In a DST gap or fold, picks what Python's zoneinfo
 * picks for fold=0: the offset in force just before the transition.
 */
export function toInstant(wall: number, tz: string): number {
  const offset = (instant: number) => toWall(instant, tz) - instant;
  const before = offset(wall - DAY); // the offsets around it (one transition a day at most)
  const after = offset(wall + DAY);
  const valid = [wall - before, wall - after].filter((i) => toWall(i, tz) === wall).sort((a, b) => a - b);
  return valid.length ? valid[0] : wall - before; // fold: the first one; gap: the earlier offset
}

/** UTC offset of a wall time, e.g. "-05:00". */
export function offsetOf(wall: number, tz: string): string {
  const m = Math.round((wall - toInstant(wall, tz)) / MIN);
  const sign = m < 0 ? "-" : "+";
  const a = Math.abs(m);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Wall time parts (all from the UTC getters, since wall times are encoded as UTC). */
export function parts(wall: number) {
  const d = new Date(wall);
  return {
    y: d.getUTCFullYear(),
    mo: d.getUTCMonth() + 1,
    d: d.getUTCDate(),
    h: d.getUTCHours(),
    mi: d.getUTCMinutes(),
    s: d.getUTCSeconds(),
    dow: d.getUTCDay(),
  };
}

/** Local midnight of a wall time. */
export const midnight = (wall: number) => wall - (((wall % DAY) + DAY) % DAY);
/** "2026-12-03", the local day a wall time falls on. */
export function dayKey(wall: number) {
  const p = parts(wall);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}`;
}
/** Same local day, at hh:mm. */
export const atTime = (wall: number, hh: number, mm = 0) => midnight(wall) + hh * HOUR + mm * MIN;

/** Floor / ceil to the quarter-hour (seconds dropped), as the scripts round blocks. */
export const floor15 = (wall: number) => wall - (((wall % (15 * MIN)) + 15 * MIN) % (15 * MIN));
export function ceil15(wall: number) {
  const noSeconds = wall - (((wall % MIN) + MIN) % MIN);
  return wall % (15 * MIN) === 0 ? wall : floor15(noSeconds) + 15 * MIN;
}

/** vlrggapi "YYYY-MM-DD HH:MM:SS" (UTC, plan §5) → instant. */
export function parseVlrTimestamp(ts: string): number | null {
  const m = ts.match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : null;
}

/** Wall time as ISO with its offset, like Python's isoformat(): 2026-12-03T17:30:00-05:00 */
export function isoLocal(wall: number, tz: string): string {
  const p = parts(wall);
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}${offsetOf(wall, tz)}`;
}

/** Instant as UTC ISO without milliseconds: 2026-12-03T22:30:00Z */
export const isoUtc = (instant: number) => new Date(instant).toISOString().replace(/\.\d{3}Z$/, "Z");

export const hhmm = (wall: number) => {
  const p = parts(wall);
  return `${pad(p.h)}:${pad(p.mi)}`;
};

/** 12-hour clock for viewers: 5:00 PM, 12:15 AM. */
export const clock12 = (wall: number) => {
  const p = parts(wall);
  return `${p.h % 12 || 12}:${pad(p.mi)} ${p.h < 12 ? "AM" : "PM"}`;
};
