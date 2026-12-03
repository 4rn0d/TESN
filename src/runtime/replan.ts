import { getDb } from "@/db";
import { toWall } from "@/planner/time";
import { resetPlayout } from "./ersatztv";
import type { JobResult } from "./jobs";
import { liveSignature, planWindow, renderedChannels } from "./plan-service";

type Db = ReturnType<typeof getDb>;

/** Don't reset a channel more often than this, whatever changes. */
export const RESET_COOLDOWN_MS = 10 * 60_000;

/** Signature entries ("key|title|startISO|endISO") still to come at `nowMs`. */
const ahead = (sig: string[], nowMs: number) => sig.filter((s) => Date.parse(s.split("|").at(-1)!) > nowMs).sort();

/** What changed between two signatures, for the log. */
export function signatureDiff(before: string[], after: string[]) {
  const b = new Set(before);
  const a = new Set(after);
  return {
    gone: before.filter((s) => !a.has(s)),
    added: after.filter((s) => !b.has(s)),
  };
}

/**
 * Playout resets after a plan change (plan module 4). ErsatzTV keeps what it
 * built until the playout is reset, so when the live stretches of a
 * renderer-driven channel change (a match added, moved, a block ending later
 * or a feed swapped), the channel is reset and rebuilds from the new plan.
 * Only live stretches count: the grid between them doesn't move by itself.
 */
export async function replanJob(db: Db = getDb(), nowMs = Date.now()): Promise<JobResult> {
  const lines: string[] = [];
  let failed = false;
  for (const row of renderedChannels(db, nowMs)) {
    const servedTo = Date.parse(row.lastTo);
    if (servedTo <= nowMs) continue;
    const { plan } = planWindow(nowMs, servedTo, db);
    const cp = plan.channels.find((c) => c.channel.number === row.number);
    if (!cp) continue;
    const now = ahead(liveSignature(cp, plan.tz, toWall(nowMs, plan.tz), toWall(servedTo, plan.tz)), nowMs);
    const served = ahead(row.liveSignature, nowMs);
    if (JSON.stringify(now) === JSON.stringify(served)) continue;
    const { gone, added } = signatureDiff(served, now);
    const what = [...gone.map((s) => `- ${s}`), ...added.map((s) => `+ ${s}`)].join("\n");
    if (row.lastResetAt && nowMs - Date.parse(row.lastResetAt) < RESET_COOLDOWN_MS) {
      lines.push(`${row.number}: live plan changed, reset waits for the cooldown\n${what}`);
      continue;
    }
    const r = await resetPlayout(row.number, "live plan changed", db);
    failed ||= !r.ok;
    lines.push(`${row.number}: live plan changed → reset ${r.result}\n${what}`);
  }
  return { ok: !failed, message: lines.join("\n"), quiet: lines.length === 0 };
}
