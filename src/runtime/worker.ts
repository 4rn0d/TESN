import { loadConfig } from "@/config/store";
import { classify } from "@/events/classify";
import { cachedEvents, refreshIfStale } from "@/events/discover";
import { refreshMatchesIfStale, refreshStatus } from "@/planner/matches";
import { runJob, type JobResult } from "./jobs";
import { liveWatchJob } from "./live-watch";
import { replanJob } from "./replan";

/**
 * In-process scheduler (plan module 4): replaces the `warm` cron and the
 * tesn_live_watch.py cron. One timer per job; a job never overlaps itself.
 * Off with TESN_WORKER=off (tests, a second instance on the same database).
 */

async function vlrJob(): Promise<JobResult> {
  const doc = loadConfig();
  const r = await refreshIfStale(doc.settings.vlrApiUrl);
  const liveIds = classify(cachedEvents(), doc)
    .filter((e) => e.live)
    .map((e) => e.vlrEventId);
  const wasRunning = refreshStatus().running;
  refreshMatchesIfStale(doc.settings.vlrApiUrl, liveIds);
  const started = !wasRunning && refreshStatus().running;
  if (r && !r.ok) return { ok: false, message: `events: ${r.error}` };
  if (!r && !started) return { ok: true, message: "", quiet: true };
  return {
    ok: true,
    message: [r?.ok && `events: ${r.count} listed`, started && `matches of ${liveIds.length} live event(s): refreshing`].filter(Boolean).join("; "),
  };
}

const JOBS = [
  { name: "vlr" as const, everyMs: 5 * 60_000, run: vlrJob },
  { name: "live-watch" as const, everyMs: 2 * 60_000, run: () => liveWatchJob() },
  { name: "replan" as const, everyMs: 5 * 60_000, run: () => replanJob() },
];

const g = globalThis as unknown as { tesnWorker?: { timers: NodeJS.Timeout[]; running: Set<string>; startedAt: string } };

export const workerInfo = () =>
  g.tesnWorker
    ? { running: true, startedAt: g.tesnWorker.startedAt, jobs: JOBS.map((j) => ({ name: j.name, everyMinutes: j.everyMs / 60_000 })) }
    : { running: false, startedAt: null, jobs: JOBS.map((j) => ({ name: j.name, everyMinutes: j.everyMs / 60_000 })) };

export function startWorker() {
  if (process.env.TESN_WORKER === "off" || g.tesnWorker) return;
  const state = { timers: [] as NodeJS.Timeout[], running: new Set<string>(), startedAt: new Date().toISOString() };
  g.tesnWorker = state;
  for (const job of JOBS) {
    const tick = async () => {
      if (state.running.has(job.name)) return;
      state.running.add(job.name);
      try {
        await runJob(job.name, job.run);
      } finally {
        state.running.delete(job.name);
      }
    };
    // first run shortly after start (staggered), then on the interval
    state.timers.push(setTimeout(tick, 20_000 + state.timers.length * 15_000));
    state.timers.push(setInterval(tick, job.everyMs));
  }
  for (const t of state.timers) t.unref?.();
}
