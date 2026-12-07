import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { renderChannel } from "@/db/schema";
import { loadConfig } from "@/config/store";
import { API_KEY_ENV, ersatztvApiKey } from "./api-key";

type Db = ReturnType<typeof getDb>;

/**
 * POST /api/channels/<number>/playout/reset, as tesn_live_watch.py does: the
 * playout is rebuilt from now, so the renderer fetches a fresh plan.
 */
export async function resetPlayout(number: string, reason: string, db: Db = getDb()) {
  const { settings } = loadConfig(db);
  const { key } = ersatztvApiKey(db);
  let result: string;
  let ok = false;
  // a test instance (deploy/docker-compose.dev.yaml) must never touch the real channels
  if (process.env.TESN_ERSATZTV_RESETS === "off") result = "skipped: resets are off on this instance (TESN_ERSATZTV_RESETS=off)";
  else if (!key) result = `no ErsatzTV API key (Settings, or ${API_KEY_ENV} in the compose file)`;
  else {
    try {
      const res = await fetch(`${settings.ersatztvUrl.replace(/\/$/, "")}/api/channels/${encodeURIComponent(number)}/playout/reset`, {
        method: "POST",
        headers: { "X-Etv-Api-Key": key },
        signal: AbortSignal.timeout(60_000),
      });
      ok = res.ok;
      result = `HTTP ${res.status}`;
    } catch (e) {
      result = `unreachable: ${(e as Error).message}`;
    }
  }
  db.update(renderChannel)
    .set({ lastResetAt: new Date().toISOString(), lastResetReason: reason, lastResetResult: result })
    .where(eq(renderChannel.number, number))
    .run();
  return { ok, result };
}

/** ErsatzTV's own guide, to be rewritten by src/runtime/xmltv.ts. */
export async function fetchErsatztvXmltv(db: Db = getDb()): Promise<string> {
  const { settings } = loadConfig(db);
  const res = await fetch(`${settings.ersatztvUrl.replace(/\/$/, "")}/iptv/xmltv.xml`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`ErsatzTV XMLTV: HTTP ${res.status}`);
  return res.text();
}

/**
 * Settings → "Test ErsatzTV": a read-only call with the key (GET /api/channels),
 * so a wrong URL or key shows up before a reset is ever needed.
 */
export async function testErsatztvApi(key: string | null, db: Db = getDb()): Promise<{ ok: boolean; message: string }> {
  const { settings, channels } = loadConfig(db);
  const url = `${settings.ersatztvUrl.replace(/\/$/, "")}/api/channels`;
  let res: Response;
  try {
    res = await fetch(url, { headers: key ? { "X-Etv-Api-Key": key } : {}, signal: AbortSignal.timeout(10_000) });
  } catch (e) {
    return { ok: false, message: `ErsatzTV unreachable at ${url} (${(e as Error).message}): check the ErsatzTV URL above.` };
  }
  if (res.status === 401 || res.status === 403) return { ok: false, message: `ErsatzTV refused the key (HTTP ${res.status}).` };
  if (!res.ok) return { ok: false, message: `ErsatzTV answered HTTP ${res.status} at ${url}.` };
  let numbers: string[] = [];
  try {
    const data = (await res.json()) as unknown;
    const list = Array.isArray(data) ? data : [];
    numbers = list.map((c) => String((c as { number?: unknown }).number ?? "")).filter(Boolean);
  } catch {
    return { ok: false, message: `${url} answered, but not with JSON: is this ErsatzTV?` };
  }
  const missing = channels.map((c) => c.number).filter((n) => !numbers.includes(n));
  const keyNote = key ? "key accepted" : "no key sent: resets will still need one";
  return {
    ok: !!key,
    message:
      `ErsatzTV OK (${keyNote}): ${numbers.length} channel(s).` +
      (missing.length ? ` Not in ErsatzTV yet: ${missing.join(", ")}.` : " All TESN channels found."),
  };
}
