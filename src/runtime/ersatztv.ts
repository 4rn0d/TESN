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
  if (!key) result = `no ErsatzTV API key (Settings, or ${API_KEY_ENV} in the compose file)`;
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
