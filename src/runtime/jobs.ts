import { desc, lt } from "drizzle-orm";
import { getDb } from "@/db";
import { jobRun } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

export type JobName = "vlr" | "live-watch" | "replan" | "reset";
export type JobResult = { ok: boolean; message: string; quiet?: boolean };

const KEEP = 500;

/** Runs a job and records it. `quiet` results (nothing happened) are not recorded. */
export async function runJob(job: JobName, fn: () => Promise<JobResult>, db: Db = getDb()): Promise<JobResult> {
  const startedAt = new Date().toISOString();
  let result: JobResult;
  try {
    result = await fn();
  } catch (e) {
    result = { ok: false, message: (e as Error).message };
  }
  if (!result.quiet) recordJob(job, startedAt, result, db);
  return result;
}

export function recordJob(job: JobName, startedAt: string, r: JobResult, db: Db = getDb()) {
  const row = db
    .insert(jobRun)
    .values({ job, startedAt, finishedAt: new Date().toISOString(), ok: r.ok, message: r.message.slice(0, 2000) })
    .returning({ id: jobRun.id })
    .get();
  db.delete(jobRun).where(lt(jobRun.id, row.id - KEEP)).run();
}

export function recentJobs(limit = 40, db: Db = getDb()) {
  return db.select().from(jobRun).orderBy(desc(jobRun.id)).limit(limit).all();
}
