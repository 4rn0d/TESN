import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { renderChannel, type PoolStatus } from "@/db/schema";
import { allFeeds, type ConfigDoc } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { classify } from "@/events/classify";
import { cachedEvents, refreshIfStale } from "@/events/discover";
import { cachedMatches, refreshMatchesIfStale } from "@/planner/matches";
import { planNetwork } from "@/planner/plan";
import { POSTGAME, type ChannelPlan } from "@/planner/build";
import { dayPoolKey, teamsOf, teamsQuery, templatedPools, type DayInfo, type ShowRun } from "@/planner/shows";
import { TEAMS_PLACEHOLDER } from "@/config/schema";
import { resolveChannel } from "@/config/pool-refs";
import { isoLocal, isoUtc, toInstant } from "@/planner/time";
import { loadLiveEnds } from "./live-ends";

type Db = ReturnType<typeof getDb>;

/**
 * The network plan for [fromMs, toMs] from cached data only: no vlrggapi call
 * waits here (a renderer build has 30 s in all). Stale caches are refreshed in
 * the background for the next build; the worker keeps them fresh anyway.
 */
export function planWindow(fromMs: number, toMs: number, db: Db = getDb()) {
  const doc = loadConfig(db);
  void refreshIfStale(doc.settings.vlrApiUrl, db).catch(() => {});
  const events = classify(cachedEvents(db), doc);
  const liveIds = events.filter((e) => e.live).map((e) => e.vlrEventId);
  refreshMatchesIfStale(doc.settings.vlrApiUrl, liveIds, db);
  const { matches, details } = cachedMatches(liveIds, db);
  const plan = planNetwork({ doc, events, matches, details, now: fromMs, to: toMs, liveEnds: loadLiveEnds(db) });
  return { doc, events, plan };
}

/**
 * ErsatzTV keeps a deleted file in its trash (state FileNotFound) and a missing
 * media-server item as Unavailable, and its search returns them like any other
 * item: every search the renderer declares leaves them out, so a pool never
 * schedules something that can't play.
 */
export const PLAYABLE_ONLY = "NOT state:FileNotFound AND NOT state:Unavailable";
export const withoutTrash = (query: string) => `(${query}) AND ${PLAYABLE_ONLY}`;

/** What a channel's renderer declares: its pools, the relays of the feeds it carries, and its grid (offline fallback). */
/** The pool that closes gaps exactly (see src/planner/build.ts). */
export const FILLER = "FILLER";

/** Settings → Filler, when set: the FILLER pool of every channel. */
export function fillerPool(doc: ConfigDoc) {
  const query = doc.settings.fillerQuery;
  return query ? { key: FILLER, kind: "search" as const, query, order: "shuffle" as const } : null;
}

/**
 * `days`: the plan's matches per day. A pool whose query has {teams} is
 * declared once per day that has teams, as POOL@YYYY-MM-DD (shows use it on
 * that day), after every other pool so the others keep their shuffle seeds.
 */
export function contentFor(doc: ConfigDoc, number: string, days: DayInfo = new Map()) {
  const found = doc.channels.find((c) => c.number === number);
  if (!found) return null;
  const ch = resolveChannel(found, doc.pools);
  const templated = templatedPools(ch);
  const perDay = ch.pools
    .filter((p) => templated.has(p.key))
    .flatMap((p) =>
      [...days.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([day, info]) => ({ day, teams: teamsOf(info.matches) }))
        .filter((d) => d.teams.length)
        .map((d) => ({ key: dayPoolKey(p.key, d.day), kind: p.kind, query: p.query.split(TEAMS_PLACEHOLDER).join(teamsQuery(d.teams)), order: p.order })),
    );
  // a daypart airing a show: offline (app down), the grid plays the show's first pool
  const showPool = (key: string) => {
    const s = doc.shows.find((x) => x.key === key);
    const p = s?.rundown.find((seg) => !templated.has(seg.pool))?.pool;
    return s ? (p ?? null) : key;
  };
  const feeds = new Map(allFeeds(doc).map((f) => [f.liveKey, f]));
  const relays = ch.liveKeys.flatMap((k) => {
    const f = feeds.get(k);
    return f?.relaySearch ? [{ key: k, kind: "search" as const, query: f.relaySearch, order: "chronological" as const }] : [];
  });
  const own = new Set(relays.map((r) => r.key));
  const filler = fillerPool(doc);
  if (filler) own.add(FILLER);
  // POSTGAME (rest of a slot after an early end): the channel's own, else its RECAP query.
  // Declared last: ErsatzTV seeds each pool's shuffle with its declaration index, so
  // adding it never changes what the other pools air.
  const pick = (k: string) => ch.pools.find((p) => p.key === k);
  const pg = pick(POSTGAME) ?? (pick("RECAP") ? { ...pick("RECAP")!, key: POSTGAME } : null);
  own.add(POSTGAME);
  for (const k of templated) own.add(k);
  return {
    channel: ch.number,
    name: ch.name,
    timezone: doc.settings.timezone,
    /** The renderer starts day-grid programmes on these marks, with filler in between (0 = off). */
    alignMinutes: doc.settings.alignMinutes,
    pools: [
      ...relays,
      ...ch.pools.filter((p) => !own.has(p.key)).map(({ key, kind, query, order }) => ({ key, kind, query, order })),
      ...(filler ? [filler] : []),
      ...(pg ? [{ key: POSTGAME, kind: pg.kind, query: pg.query, order: pg.order }] : []),
      ...perDay,
    ].map((p) => (p.kind === "search" ? { ...p, query: withoutTrash(p.query) } : p)),
    /**
     * The renderer wraps each shuffled pool in a one-entry ErsatzTV playlist:
     * ErsatzTV's history saves a playlist's shuffle seed, not a search's, so after
     * a reset a wrapped pool picks up exactly where it was, even after it has
     * gone through all its items once. With the slot kept on an early end, a
     * reset then rebuilds the same programmes after the slot.
     */
    stableShuffle: true,
    dayparts: ch.dayparts.map(({ start, end, pool, fallback }) => ({ start, end, pool: showPool(pool) ?? fallback, fallback })),
  };
}

export type RendererStep =
  | {
      op: "pad";
      content: string;
      until: string;
      fallback: string;
      trim: boolean;
      stopBeforeEnd: boolean;
      title: string | null;
      fill: { pools: string[]; title: string | null } | null;
    }
  | { op: "count"; content: string; count: number }
  | { op: "epg_start"; title: string }
  | { op: "epg_stop" }
  | { op: "show"; until: string; candidates: ShowRun[]; fallback: string };

/**
 * The channel's steps as the renderer replays them: times as local ISO with
 * offset (what ErsatzTV's pad_until_exact takes), and only pools the renderer
 * declared. No `at`: the real clock decides, the simulated one was an estimate.
 */
export function rendererSteps(cp: ChannelPlan, tz: string, declared: Set<string>) {
  const warnings: string[] = [];
  const known = (key: string, why: string) => {
    if (declared.has(key)) return true;
    warnings.push(`${why}: pool ${key} isn't declared for channel ${cp.channel.number}`);
    return false;
  };
  const steps: RendererStep[] = [];
  for (const s of cp.steps) {
    switch (s.op) {
      case "pad": {
        const fallback = declared.has(s.fallback) ? s.fallback : FILLER;
        const content = known(s.content, "pad") ? s.content : fallback;
        const fill = s.fill ? { pools: s.fill.pools.filter((p) => declared.has(p)), title: s.fill.title } : null;
        steps.push({ op: "pad", content, until: isoLocal(s.until, tz), fallback, trim: s.trim, stopBeforeEnd: s.stopBeforeEnd, title: s.title, fill });
        break;
      }
      case "count":
        if (known(s.content, "show")) steps.push({ op: "count", content: s.content, count: s.count });
        break;
      case "epg_start":
        steps.push({ op: "epg_start", title: s.title });
        break;
      case "epg_stop":
        steps.push({ op: "epg_stop" });
        break;
      case "show": {
        // only candidates whose pools are all declared; a missing bumper: ads instead
        const fallback = declared.has(s.fallback) ? s.fallback : FILLER;
        const candidates = s.candidates
          .filter((c) => c.segments.every((seg) => known(seg.pool, `show ${c.key}`)))
          .map((c) => ({
            ...c,
            segments: c.segments.map((seg) => ({ ...seg, fallback: declared.has(seg.fallback) ? seg.fallback : FILLER })),
            ...(c.bumper && !declared.has(c.bumper) ? { bumper: null, ending: "ads" as const } : {}),
          }));
        const until = isoLocal(s.until, tz);
        if (candidates.length) steps.push({ op: "show", until, candidates, fallback });
        else {
          // nothing of it can air: the placement's pool, as a plain stretch
          steps.push({ op: "pad", content: fallback, until, fallback, trim: false, stopBeforeEnd: true, title: null, fill: null });
          steps.push({ op: "pad", content: FILLER, until, fallback: FILLER, trim: true, stopBeforeEnd: true, title: null, fill: null });
        }
        break;
      }
    }
  }
  return { steps, warnings: [...new Set(warnings)] };
}

/**
 * The live stretches a channel airs within [from, to] (wall times): what a
 * reset is worth doing for. Stretches already over are left out, so time
 * passing alone never changes it.
 */
export function liveSignature(cp: ChannelPlan, tz: string, fromWall: number, toWall: number): string[] {
  return cp.placements
    .filter((p) => p.end > fromWall && p.start < toWall)
    .map((p) => `${p.block.key}|${p.title}|${isoUtc(toInstant(p.start, tz))}|${isoUtc(toInstant(p.end, tz))}`);
}

const POOL_STATUSES: readonly PoolStatus[] = ["ok", "empty", "failed"];

/**
 * The renderer's `pools` parameter: what each declared pool had at the build
 * (KEY:ok,KEY:empty,KEY:failed). Malformed entries are dropped; null when absent.
 */
export function parsePoolStatus(raw: string | null): Record<string, PoolStatus> | null {
  if (raw === null) return null;
  const out: Record<string, PoolStatus> = {};
  for (const entry of raw.split(",")) {
    const i = entry.lastIndexOf(":");
    const key = entry.slice(0, i);
    const status = entry.slice(i + 1) as PoolStatus;
    if (i > 0 && /^[A-Z][A-Z0-9_]*(@\d{4}-\d\d-\d\d)?$/.test(key) && POOL_STATUSES.includes(status)) out[key] = status;
  }
  return out;
}

/**
 * The plan served to one renderer build; records that the channel is
 * renderer-driven, and what its pools had (`poolStatus`, from renderers that report it).
 */
export function servePlan(number: string, fromMs: number, toMs: number, db: Db = getDb(), poolStatus: Record<string, PoolStatus> | null = null) {
  const { doc, plan } = planWindow(fromMs, toMs, db);
  const content = contentFor(doc, number, plan.days);
  const cp = plan.channels.find((c) => c.channel.number === number);
  if (!content || !cp) return null;
  const { steps, warnings } = rendererSteps(cp, plan.tz, new Set(content.pools.map((p) => p.key)));
  const generatedAt = isoUtc(Date.now());
  const hash = crypto.createHash("sha1").update(JSON.stringify(steps)).digest("hex").slice(0, 6);
  const version = `${generatedAt}-${hash}`;
  // A "continue" build starts where the playout ends: what earlier builds placed
  // before `from` is still on the channel, so keep those stretches too.
  const before = renderStatus(number, db)?.liveSignature ?? [];
  const now = Date.now();
  const kept = before.filter((s) => {
    const [start, end] = s.split("|").slice(-2);
    return Date.parse(end) > now && Date.parse(start) < fromMs;
  });
  const signature = [...new Set([...kept, ...liveSignature(cp, plan.tz, plan.from, plan.to)])];
  const row = {
    lastFetchAt: generatedAt,
    lastVersion: version,
    lastFrom: isoUtc(fromMs),
    lastTo: isoUtc(toMs),
    lastSteps: steps.length,
    liveSignature: signature,
    ...(poolStatus ? { poolStatus } : {}),
  };
  db.insert(renderChannel).values({ number, ...row }).onConflictDoUpdate({ target: renderChannel.number, set: row }).run();
  return {
    version,
    channel: number,
    timezone: plan.tz,
    from: isoLocal(plan.from, plan.tz),
    to: isoLocal(plan.to, plan.tz),
    steps,
    warnings,
  };
}

export const RENDERED_WITHIN_MS = 2 * 24 * 3600_000;

/** Channels whose playout fetched a plan in the last 2 days: the only ones the app resets. */
export function renderedChannels(db: Db = getDb(), now = Date.now()) {
  return db
    .select()
    .from(renderChannel)
    .all()
    .filter((r) => now - Date.parse(r.lastFetchAt) < RENDERED_WITHIN_MS);
}

export function renderStatus(number: string, db: Db = getDb()) {
  return db.select().from(renderChannel).where(eq(renderChannel.number, number)).get() ?? null;
}
