import { eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { settings, vlrMatch } from "@/db/schema";
import { DAY, parseVlrTimestamp, toInstant } from "./time";
import type { Match, MatchDetails } from "./types";

type Db = ReturnType<typeof getDb>;

// vlrggapi allows 20 details calls a minute (as the scripts: 3.2 s apart).
const DETAILS_SPACING_MS = 3_200;
// Re-ask when streams are known after 6 h, when unknown (TBD) after 1 h.
const DETAILS_TTL_MS = 6 * 3600_000;
const UNKNOWN_TTL_MS = 3600_000;
const LISTS_STALE_MS = 10 * 60_000;
// Best-of = the number of map slots in economy_by_map (vlr lists the slots
// before a match is played: 3 for a Bo3, 5 for a Bo5). If vlrggapi refuses that
// include, streams only: best-of then comes from the series name (bestOf()).
const DETAILS_WITH_MAPS = "light=true&include=streams,economy_by_map";
const DETAILS_STREAMS_ONLY = "light=true&include=streams";
const LAST_LISTS = "matches.lastRefresh";

type ApiMatch = {
  match_id: string | number;
  unix_timestamp?: string;
  /** As vlr lists it, in US Eastern time: "Sun, December 6, 2026" and "5:00 PM". */
  date?: string;
  time?: string;
  event_series?: string;
  status?: string;
  team1?: { name?: string };
  team2?: { name?: string };
};

const base = (url: string) => url.replace(/\/+$/, "");

/** The time zone of vlr's listed date and time (checked against unix_timestamp: 3:00 AM = 08:00 UTC in December). */
export const VLR_LISTED_TZ = "America/New_York";
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A match's start from vlr's listed date and time ("Sun, December 6, 2026",
 * "5:00 PM", US Eastern), as a vlrggapi timestamp (UTC). vlrggapi drops
 * unix_timestamp once a match is live or over: this is the fallback for a match
 * never seen before then. null when either part is missing or unreadable.
 */
export function listedTimestamp(date: string | undefined, time: string | undefined): string | null {
  const d = /(\w+) (\d{1,2}), (\d{4})/.exec(date ?? "");
  const t = /^(\d{1,2}):(\d{2}) ([AP]M)$/i.exec((time ?? "").trim());
  const month = d ? MONTHS.indexOf(d[1].toLowerCase()) : -1;
  if (!d || !t || month < 0) return null;
  const hour = (+t[1] % 12) + (t[3].toUpperCase() === "PM" ? 12 : 0);
  const at = new Date(toInstant(Date.UTC(+d[3], month, +d[2], hour, +t[2]), VLR_LISTED_TZ));
  return `${at.getUTCFullYear()}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())} ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}:00`;
}

/** How far vlrggapi's own start may be from vlr's listed date and time before the listing wins. */
const LISTED_WINS_AFTER_MS = 12 * 3600_000;

/**
 * A match's start: vlrggapi's own `unix_timestamp`, unless vlr's listed date and
 * time put the match more than 12 h away. Then the listing, as vlr shows it.
 * vlrggapi has returned starts about a month early for whole events (the 2027
 * Kickoffs: Jan 28 listed, Dec 27 as unix_timestamp), which put live blocks on
 * days with no match. 12 h is more than any time-zone slip of the listing.
 */
export function matchStart(timestamp: string | null, listed: string | null): string | null {
  if (!timestamp) return listed;
  if (!listed) return timestamp;
  const own = parseVlrTimestamp(timestamp);
  const shown = parseVlrTimestamp(listed);
  if (own === null) return listed;
  if (shown === null) return timestamp;
  return Math.abs(own - shown) > LISTED_WINS_AFTER_MS ? listed : timestamp;
}

/** A listed match: `timestamp` is its start (null once live or over, see matchStart), `listed` the start from the listed date and time. */
export type ListedMatch = Match & { listed: string | null };

/** GET /v2/events/matches: the event's matches, team names only. */
export async function fetchEventMatches(apiUrl: string, eventId: number): Promise<ListedMatch[]> {
  const res = await fetch(`${base(apiUrl)}/v2/events/matches?event_id=${eventId}`, {
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`event ${eventId} matches: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: { segments?: ApiMatch[] } };
  return (body.data?.segments ?? []).map((m) => ({
    id: String(m.match_id),
    eventId,
    timestamp: m.unix_timestamp ? matchStart(m.unix_timestamp, listedTimestamp(m.date, m.time)) : null,
    series: m.event_series ?? "",
    team1: m.team1?.name || "TBD",
    team2: m.team2?.name || "TBD",
    status: m.status ?? "",
    listed: listedTimestamp(m.date, m.time),
  }));
}

let lastDetailsCall = 0;

/** GET /v2/match/details (light): stream URLs, and best-of from the map count. Never scores. */
export async function fetchDetails(apiUrl: string, matchId: string): Promise<MatchDetails> {
  let lastError = "";
  for (const v of [DETAILS_WITH_MAPS, DETAILS_STREAMS_ONLY]) {
    const wait = DETAILS_SPACING_MS - (Date.now() - lastDetailsCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastDetailsCall = Date.now();
    const res = await fetch(`${base(apiUrl)}/v2/match/details?match_id=${matchId}&${v}`, {
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
    if (res.status === 400) {
      lastError = "HTTP 400";
      continue; // include refused: streams only
    }
    if (!res.ok) throw new Error(`match ${matchId} details: HTTP ${res.status}`);
    const seg = ((await res.json()) as { data?: { segments?: { streams?: { url?: string }[]; economy_by_map?: unknown[] }[] } })
      .data?.segments?.[0];
    return {
      streams: (seg?.streams ?? []).map((s) => s.url ?? "").filter(Boolean),
      bo: seg?.economy_by_map?.length || null, // the slot count only, never the rows (no scores)
    };
  }
  throw new Error(`match ${matchId} details: ${lastError}`);
}

// ---- cache in SQLite -----------------------------------------------------------

/**
 * vlrggapi drops a match's unix_timestamp once it is live or over: the start
 * cached while it was upcoming is kept (else its live block would vanish as it
 * goes live), and the listed date and time fill in a match never seen before.
 * Either way the listing overrides a start more than 12 h off (matchStart).
 */
export function saveMatches(matches: (Match & { listed?: string | null })[], db: Db = getDb()) {
  const listedAt = new Date().toISOString();
  db.transaction((tx) => {
    for (const m of matches) {
      const row = { eventId: m.eventId, series: m.series, team1: m.team1, team2: m.team2, status: m.status, listedAt };
      const listed = m.listed ?? null;
      // no start from vlrggapi (live or over): the cached one, checked against the
      // listing too, so a wrong start cached before matchStart is corrected
      const cached = m.timestamp
        ? null
        : (tx.select({ timestamp: vlrMatch.timestamp }).from(vlrMatch).where(eq(vlrMatch.id, m.id)).get()?.timestamp ?? null);
      const timestamp = m.timestamp ?? matchStart(cached, listed);
      tx.insert(vlrMatch)
        .values({ id: m.id, ...row, timestamp })
        .onConflictDoUpdate({
          target: vlrMatch.id,
          set: { ...row, timestamp: sql`coalesce(${timestamp}, ${vlrMatch.timestamp})` },
        })
        .run();
    }
  });
}

function saveDetails(id: string, d: MatchDetails | { error: string }, db: Db) {
  const at = new Date().toISOString();
  const set =
    "error" in d
      ? { detailsAt: at, detailsError: d.error, streams: [] as string[], bestOf: null }
      : { detailsAt: at, detailsError: null, streams: d.streams, bestOf: d.bo };
  db.update(vlrMatch).set(set).where(eq(vlrMatch.id, id)).run();
}

/** Cached matches of these events, and the details known for them. */
export function cachedMatches(eventIds: number[], db: Db = getDb()) {
  const rows = eventIds.length ? db.select().from(vlrMatch).where(inArray(vlrMatch.eventId, eventIds)).all() : [];
  const matches: Match[] = rows.map((r) => ({
    id: r.id,
    eventId: r.eventId,
    timestamp: r.timestamp,
    series: r.series,
    team1: r.team1,
    team2: r.team2,
    status: r.status,
  }));
  const details = new Map<string, MatchDetails>(
    rows.filter((r) => r.detailsAt && r.streams).map((r) => [r.id, { streams: r.streams!, bo: r.bestOf }]),
  );
  return { matches, details, rows };
}

/** Matches in the planning window whose details are missing or old. */
function needingDetails(eventIds: number[], days: number, db: Db) {
  const now = Date.now();
  return cachedMatches(eventIds, db)
    .rows.filter((r) => {
      const t = r.timestamp ? parseVlrTimestamp(r.timestamp) : null;
      if (t === null || t < now - DAY || t > now + (days + 1) * DAY) return false;
      if (!r.detailsAt) return true;
      // streams or best-of still unknown: ask again sooner
      const ttl = r.streams?.length && r.bestOf ? DETAILS_TTL_MS : UNKNOWN_TTL_MS;
      return now - Date.parse(r.detailsAt) > ttl;
    })
    .sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? "")) // soonest first
    .map((r) => r.id);
}

// ---- refresh (lists now, details in the background) ---------------------------------

export type MatchRefreshStatus = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  /** Details calls done / planned in the current or last run. */
  done: number;
  total: number;
  error: string | null;
};

const g = globalThis as unknown as { tesnMatchRefresh?: MatchRefreshStatus };
export const refreshStatus = (): MatchRefreshStatus =>
  g.tesnMatchRefresh ?? { running: false, startedAt: null, finishedAt: null, done: 0, total: 0, error: null };

export function lastListRefresh(db: Db = getDb()): string | null {
  const row = db.select().from(settings).where(eq(settings.key, LAST_LISTS)).get();
  return row ? (JSON.parse(row.value) as string) : null;
}

/**
 * Fetch the match lists of these events (a few seconds), then the missing
 * details one by one, 3.2 s apart. With `background`, details continue after
 * this returns; only one refresh runs at a time.
 */
export async function refreshMatches(
  apiUrl: string,
  eventIds: number[],
  { days = 3, background = false, db = getDb() }: { days?: number; background?: boolean; db?: Db } = {},
): Promise<MatchRefreshStatus> {
  if (refreshStatus().running) return refreshStatus();
  const status: MatchRefreshStatus = { running: true, startedAt: new Date().toISOString(), finishedAt: null, done: 0, total: 0, error: null };
  g.tesnMatchRefresh = status;
  try {
    for (const id of eventIds) saveMatches(await fetchEventMatches(apiUrl, id), db);
    const at = JSON.stringify(new Date().toISOString());
    db.insert(settings).values({ key: LAST_LISTS, value: at, updatedAt: new Date().toISOString() })
      .onConflictDoUpdate({ target: settings.key, set: { value: at } }).run();
  } catch (e) {
    Object.assign(status, { running: false, finishedAt: new Date().toISOString(), error: (e as Error).message });
    return status;
  }
  const todo = needingDetails(eventIds, days, db);
  status.total = todo.length;
  const details = (async () => {
    for (const id of todo) {
      try {
        saveDetails(id, await fetchDetails(apiUrl, id), db);
      } catch (e) {
        status.error = (e as Error).message;
        saveDetails(id, { error: status.error }, db); // negative cache: don't hammer the API
        if (/HTTP 429/.test(status.error)) break;
      }
      status.done++;
    }
    status.running = false;
    status.finishedAt = new Date().toISOString();
  })();
  if (!background) await details;
  return status;
}

/** Start a background refresh when the lists are older than 10 minutes. */
export function refreshMatchesIfStale(apiUrl: string, eventIds: number[], db: Db = getDb()) {
  const last = lastListRefresh(db);
  if (eventIds.length === 0 || refreshStatus().running) return;
  if (last && Date.now() - Date.parse(last) < LISTS_STALE_MS) return;
  void refreshMatches(apiUrl, eventIds, { background: true, db });
}
