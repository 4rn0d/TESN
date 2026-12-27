"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth/dal";
import { resetPlayout, testErsatztvApi } from "./ersatztv";
import { recordJob, runJob } from "./jobs";
import { liveWatchJob } from "./live-watch";
import { replanJob } from "./replan";
import { ersatztvApiKey, setErsatztvApiKey } from "./api-key";
import { rotateServiceToken } from "./token";

const back = (q: string): never => redirect(`/ersatztv?${q}`);
const ok = (msg: string) => back(`saved=${encodeURIComponent(msg)}`);
const fail = (msg: string) => back(`error=${encodeURIComponent(msg)}`);

export async function rotateToken() {
  await requireUser();
  rotateServiceToken();
  redirect(`/ersatztv/setup?saved=${encodeURIComponent(
    "New service token. Update render.json in ErsatzTV and the guide URL in your media server: the old token no longer works. With an ads stream set (Settings → Filler), also write each broadcast's remote stream again.",
  )}`);
}

export async function resetChannelNow(form: FormData) {
  await requireUser();
  const number = String(form.get("number") ?? "");
  if (!/^\d+$/.test(number)) fail("Unknown channel");
  const startedAt = new Date().toISOString();
  const r = await resetPlayout(number, "reset from the UI");
  recordJob("reset", startedAt, { ok: r.ok, message: `${number}: ${r.result} (from the UI)` });
  if (r.ok) ok(`Channel ${number} reset: ErsatzTV rebuilds it from the current plan.`);
  fail(`Reset of ${number} failed: ${r.result}`);
}

export async function runJobNow(form: FormData) {
  await requireUser();
  const job = String(form.get("job") ?? "");
  if (job !== "live-watch" && job !== "replan") fail("Unknown job");
  const r = await runJob(job as "live-watch" | "replan", job === "live-watch" ? () => liveWatchJob() : () => replanJob());
  if (r.ok) ok(`${job}: ${r.message || "nothing to do"}`);
  fail(`${job}: ${r.message}`);
}

/** ErsatzTV → Setup → API key. Saved only if ErsatzTV accepts it (the form also locks Save until a test passes). */
export async function saveErsatztvApiKey(form: FormData) {
  await requireUser();
  const to = (q: string): never => redirect(`/ersatztv/setup?${q}`);
  const key = String(form.get("apiKey") ?? "").trim();
  if (!key) to(`error=${encodeURIComponent("Paste the key first.")}`);
  if (!/^[!-~]{8,200}$/.test(key)) to(`error=${encodeURIComponent("That doesn't look like an API key (no spaces, 8+ characters).")}`);
  const test = await testErsatztvApi(key);
  if (!test.ok) to(`error=${encodeURIComponent(`Not saved: ${test.message}`)}`);
  setErsatztvApiKey(key);
  to(`saved=${encodeURIComponent("ErsatzTV API key saved.")}`);
}

export async function removeErsatztvApiKey() {
  await requireUser();
  setErsatztvApiKey(null);
  redirect(`/ersatztv/setup?saved=${encodeURIComponent("ErsatzTV API key removed.")}`);
}

/**
 * ErsatzTV → Setup → "Test ErsatzTV": the key typed in the field (not saved), else the
 * current one. Returns the result to the form instead of reloading the page,
 * so what was typed stays there to be saved.
 */
export async function testErsatztvKey(typed: string): Promise<{ ok: boolean; message: string }> {
  await requireUser();
  const key = typed.trim();
  return testErsatztvApi(key || ersatztvApiKey().key);
}
