import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { settings, vlrEvent } from "@/db/schema";
import type { VlrEvent } from "./classify";

// vlrggapi lists ongoing + upcoming events under q=upcoming, and events with
// a match being played under q=live (see GET /v2/events error message).
const QUERIES = ["upcoming", "live"] as const;
const STALE_AFTER_MS = 10 * 60_000;
const LAST_REFRESH = "discovery.lastRefresh";

type Db = ReturnType<typeof getDb>;
type Segment = {
  event_id: string | number;
  title: string;
  status?: string;
  region?: string;
  dates?: string;
  url_path?: string;
};

export type RefreshResult = { ok: true; count: number; at: string } | { ok: false; error: string; at: string };

/** Fetch the event lists from vlrggapi and upsert them into vlr_event. */
export async function refreshEvents(vlrApiUrl: string, db: Db = getDb()): Promise<RefreshResult> {
  const at = new Date().toISOString();
  const seen = new Map<number, Segment>();
  try {
    for (const q of QUERIES) {
      const res = await fetch(`${vlrApiUrl.replace(/\/$/, "")}/v2/events?q=${q}`, {
        signal: AbortSignal.timeout(15_000),
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`GET /v2/events?q=${q}: HTTP ${res.status}`);
      const body = (await res.json()) as { data?: { segments?: Segment[] } };
      for (const s of body.data?.segments ?? []) {
        const id = Number(s.event_id);
        if (!Number.isInteger(id) || id <= 0 || !s.title) continue;
        const known = seen.get(id);
        // q=live repeats events with a short title ("Kickoff - NA") and its own
        // region codes: keep the full listing, only take the live status from it
        if (known) known.status = "live";
        else seen.set(id, q === "live" ? { ...s, status: "live" } : s);
      }
    }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    recordRefresh(db, { ok: false, error, at });
    return { ok: false, error, at };
  }

  db.transaction((tx) => {
    for (const [id, s] of seen) {
      const row = {
        title: s.title.trim(),
        status: s.status ?? "unknown",
        regionCode: s.region ?? null,
        dates: s.dates?.trim() || null,
        url: s.url_path ?? null,
        lastSeen: at,
      };
      tx.insert(vlrEvent)
        .values({ id, ...row, firstSeen: at })
        .onConflictDoUpdate({ target: vlrEvent.id, set: row })
        .run();
    }
  });
  const result = { ok: true as const, count: seen.size, at };
  recordRefresh(db, result);
  return result;
}

function recordRefresh(db: Db, r: RefreshResult) {
  const value = JSON.stringify(r);
  db.insert(settings)
    .values({ key: LAST_REFRESH, value, updatedAt: r.at })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: r.at } })
    .run();
}

export function lastRefresh(db: Db = getDb()): RefreshResult | null {
  const row = db.select().from(settings).where(eq(settings.key, LAST_REFRESH)).get();
  return row ? (JSON.parse(row.value) as RefreshResult) : null;
}

/**
 * Events vlrggapi listed in its latest successful refresh. Events it stopped
 * listing (finished long ago) drop out; their rows stay as history.
 */
export function cachedEvents(db: Db = getDb()): VlrEvent[] {
  const last = lastRefresh(db);
  const lastOk = db
    .select({ at: sql<string | null>`max(${vlrEvent.lastSeen})` })
    .from(vlrEvent)
    .get()?.at;
  const cutoff = last?.ok ? last.at : lastOk;
  if (!cutoff) return [];
  return db
    .select()
    .from(vlrEvent)
    .where(sql`${vlrEvent.lastSeen} >= ${cutoff}`)
    .orderBy(desc(vlrEvent.id))
    .all()
    .map(({ id, title, status, regionCode, dates, url }) => ({ id, title, status, regionCode, dates, url }));
}

/** Refresh when the cache is older than 10 minutes (one call, cheap). */
export async function refreshIfStale(vlrApiUrl: string, db: Db = getDb()): Promise<RefreshResult | null> {
  const last = lastRefresh(db);
  if (last && Date.now() - Date.parse(last.at) < STALE_AFTER_MS) return null;
  return refreshEvents(vlrApiUrl, db);
}
