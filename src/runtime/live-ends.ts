import { lt } from "drizzle-orm";
import { getDb } from "@/db";
import { liveEnd } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

/** "block title|YYYY-MM-DD" → ISO instant the broadcast ended (planner input). */
export function loadLiveEnds(db: Db = getDb()): Record<string, string> {
  return Object.fromEntries(db.select().from(liveEnd).all().map((r) => [r.key, r.endedAt]));
}

export function listLiveEnds(db: Db = getDb()) {
  return db.select().from(liveEnd).all().sort((a, b) => b.endedAt.localeCompare(a.endedAt));
}

export function saveLiveEnd(row: { key: string; liveKey: string; endedAt: string; plannedEnd: string }, db: Db = getDb()) {
  db.insert(liveEnd).values(row).onConflictDoNothing().run();
}

/** Ends are only needed while their block can still be planned: forget them after 2 days. */
export function pruneLiveEnds(now = Date.now(), db: Db = getDb()) {
  db.delete(liveEnd).where(lt(liveEnd.endedAt, new Date(now - 2 * 24 * 3600_000).toISOString())).run();
}
