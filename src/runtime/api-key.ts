import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

// ErsatzTV's API key (ErsatzTV → Settings, or its api-secrets.json), for
// playout resets. From TESN_ERSATZTV_API_KEY (compose) when set, else entered
// under Settings and kept with the runtime settings: never in the config export.
const KEY = "ersatztvApiKey";
export const API_KEY_ENV = "TESN_ERSATZTV_API_KEY";

export type ApiKeySource = "env" | "settings" | null;

export function ersatztvApiKey(db: Db = getDb()): { key: string | null; source: ApiKeySource } {
  const env = process.env[API_KEY_ENV]?.trim();
  if (env) return { key: env, source: "env" };
  const row = db.select().from(settings).where(eq(settings.key, KEY)).get();
  const stored = row ? (JSON.parse(row.value) as string) : "";
  return stored ? { key: stored, source: "settings" } : { key: null, source: null };
}

export function setErsatztvApiKey(key: string | null, db: Db = getDb()) {
  if (!key) {
    db.delete(settings).where(eq(settings.key, KEY)).run();
    return;
  }
  const value = JSON.stringify(key);
  const updatedAt = new Date().toISOString();
  db.insert(settings).values({ key: KEY, value, updatedAt }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt } }).run();
}
