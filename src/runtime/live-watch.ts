import { execFile } from "node:child_process";
import { getDb } from "@/db";
import type { NetworkPlan } from "@/planner/plan";
import { dayKey, isoUtc, MIN, toInstant, toWall } from "@/planner/time";
import { resetPlayout } from "./ersatztv";
import type { JobResult } from "./jobs";
import { loadLiveEnds, pruneLiveEnds, saveLiveEnd } from "./live-ends";
import { planWindow, renderedChannels } from "./plan-service";
import { recordTwitchStatus } from "./twitch-status";

type Db = ReturnType<typeof getDb>;

/**
 * Live-end watch (port of tesn_live_watch.py). A live block is reserved until
 * "last match + best-of + buffer"; when the broadcast ends earlier, the relay
 * goes dead and ErsatzTV shows "ended early" until the next item. Every 2
 * minutes, each block on air with a Twitch channel is checked with streamlink;
 * offline on N checks in a row (never in its first minutes: pre-show) → its
 * real end is saved and the renderer-driven channels carrying it are reset. The
 * block keeps its slot: post-game (POSTGAME pool) until its planned end, then
 * the schedule as published, so the guide clients already have stays right.
 *
 * With Settings → Filler → Ads stream set, the relay (src/runtime/relay.ts)
 * plays ads until the broadcast is online: blocks starting within
 * START_AHEAD_MS, and those in their first minutes, are checked too (only to
 * record their status, never to end them), so the relay switches to the live
 * stream at most one check after it comes on.
 */

/** A block about to start is checked this early, so the relay knows at its start whether it's live. */
export const START_AHEAD_MS = 5 * MIN;

export type OnAir = {
  /** "block title|YYYY-MM-DD", the planner's live-end key. */
  id: string;
  title: string;
  liveKey: string;
  twitch: string | null;
  /** Instants. */
  start: number;
  plannedEnd: number;
  /** Channels that air the block now or later today. */
  channels: string[];
};

/**
 * Blocks on air at `nowMs` (or starting within `aheadMs`) on any channel of the
 * plan, with every channel still to air them.
 */
export function blocksOnAir(plan: NetworkPlan, nowMs: number, aheadMs = 0): OnAir[] {
  const now = toWall(nowMs, plan.tz);
  const out = new Map<string, OnAir>();
  for (const cp of plan.channels)
    for (const p of cp.placements) {
      if (!(p.start <= now + aheadMs && now < p.end)) continue;
      const id = `${p.block.title}|${dayKey(p.block.start)}`;
      const b = out.get(id) ?? {
        id,
        title: p.block.title,
        liveKey: p.block.key,
        twitch: twitchName(p.block.feed.twitch),
        start: toInstant(p.block.start, plan.tz),
        plannedEnd: toInstant(p.block.end, plan.tz),
        channels: [],
      };
      out.set(id, b);
    }
  for (const b of out.values())
    for (const cp of plan.channels)
      if (cp.placements.some((p) => `${p.block.title}|${dayKey(p.block.start)}` === b.id && p.end > now)) b.channels.push(cp.channel.number);
  return [...out.values()];
}

/** "valorant_americas", "twitch.tv/Valorant_Americas" or a full URL → "valorant_americas". */
export function twitchName(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^(www\.|m\.)/, "").replace(/^twitch\.tv\//, "").split(/[/?#]/)[0];
  return /^[a-z0-9_]{2,25}$/.test(s) ? s : null;
}

/** streamlink's verdict from its --json output: true / false, or null when unclear (= don't decide). */
export function readStreamlink(stdout: string): boolean | null {
  let data: { streams?: Record<string, unknown>; error?: unknown };
  try {
    data = JSON.parse(stdout || "{}");
  } catch {
    return null;
  }
  if (data.streams && Object.keys(data.streams).length) return true;
  const err = String(data.error ?? "");
  if (err.includes("No playable streams") || err.toLowerCase().includes("offline")) return false;
  return null;
}

const STREAMLINK = () => process.env.TESN_STREAMLINK || "streamlink";

export function isOnline(channel: string): Promise<{ online: boolean | null; detail: string }> {
  return new Promise((resolve) => {
    execFile(/*turbopackIgnore: true*/ STREAMLINK(), ["--json", `https://twitch.tv/${channel}`], { timeout: 45_000 }, (err, stdout) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT")
        return resolve({ online: null, detail: "streamlink is not installed (set TESN_STREAMLINK)" });
      const online = readStreamlink(String(stdout));
      resolve({ online, detail: online === null ? `unclear: ${String(stdout).slice(0, 200) || (err as Error)?.message}` : "" });
    });
  });
}

// ---- state (in memory, like the scripts' state file; a restart just starts counting again) ----

export type WatchStatus = {
  lastRunAt: string | null;
  watching: { id: string; twitch: string | null; offline: number; note: string }[];
  streamlink: string | null;
};
const g = globalThis as unknown as { tesnWatchCounts?: Map<string, number>; tesnWatchStatus?: WatchStatus };
const counts = () => (g.tesnWatchCounts ??= new Map());
export const watchStatus = (): WatchStatus => g.tesnWatchStatus ?? { lastRunAt: null, watching: [], streamlink: null };

export async function liveWatchJob(db: Db = getDb(), nowMs = Date.now(), check = isOnline): Promise<JobResult> {
  const { doc, plan } = planWindow(nowMs - 1000, nowMs + 6 * 3600_000, db);
  const { offlineChecks, minLiveMinutes } = doc.liveWatch;
  const ends = loadLiveEnds(db);
  const lines: string[] = [];
  const status: WatchStatus = { lastRunAt: new Date(nowMs).toISOString(), watching: [], streamlink: null };
  // the relay plays ads until the broadcast is online: it needs the status from before the start
  const relayWaits = !!doc.settings.adsStreamUrl;
  const onAir = blocksOnAir(plan, nowMs, relayWaits ? START_AHEAD_MS : 0);
  for (const id of counts().keys()) if (!onAir.some((b) => b.id === id)) counts().delete(id);

  for (const b of onAir) {
    const row = { id: b.id, twitch: b.twitch, offline: counts().get(b.id) ?? 0, note: "" };
    status.watching.push(row);
    if (ends[b.id]) { row.note = "ended"; continue; } // prettier-ignore
    if (!b.twitch) { row.note = "no Twitch channel set on the broadcast"; continue; } // prettier-ignore
    const early = nowMs < b.start + minLiveMinutes * MIN;
    if (early && !relayWaits) { row.note = `checked after the first ${minLiveMinutes} min`; continue; } // prettier-ignore
    const { online, detail } = await check(b.twitch);
    if (online === null) {
      row.note = detail;
      if (detail.startsWith("streamlink is not")) status.streamlink = detail;
      continue;
    }
    recordTwitchStatus(b.twitch, online, nowMs);
    if (early) {
      // only for the relay: never ended in its first minutes (pre-show)
      row.note = online ? "online" : nowMs < b.start ? "starts soon, not online yet (relay plays ads)" : "not online yet (relay plays ads)";
      continue;
    }
    if (online) {
      counts().delete(b.id);
      row.offline = 0;
      row.note = "online";
      continue;
    }
    const n = (counts().get(b.id) ?? 0) + 1;
    counts().set(b.id, n);
    row.offline = n;
    row.note = `offline ${n}/${offlineChecks}`;
    lines.push(`${b.title}: twitch.tv/${b.twitch} offline (${n}/${offlineChecks})`);
    if (n < offlineChecks) continue;

    const endedAt = Math.floor(nowMs / MIN) * MIN;
    saveLiveEnd({ key: b.id, liveKey: b.liveKey, endedAt: isoUtc(endedAt), plannedEnd: isoUtc(b.plannedEnd) }, db);
    counts().delete(b.id);
    row.note = "ended now";
    const rendered = new Set(renderedChannels(db, nowMs).map((r) => r.number));
    const toReset = b.channels.filter((n) => rendered.has(n));
    lines.push(`END ${b.title} at ${isoUtc(endedAt)} (planned ${isoUtc(b.plannedEnd)}); reset: ${toReset.join(", ") || "none (no renderer-driven channel carries it)"}`);
    for (const number of toReset) {
      const r = await resetPlayout(number, `${b.title} ended early`, db);
      lines.push(`  reset ${number}: ${r.result}`);
    }
  }
  pruneLiveEnds(nowMs, db);
  g.tesnWatchStatus = status;
  if (status.streamlink) return { ok: false, message: status.streamlink, quiet: false };
  return { ok: true, message: lines.join("\n") || `${onAir.length} block(s) on air`, quiet: lines.length === 0 };
}
