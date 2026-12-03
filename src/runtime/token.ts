import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { settings } from "@/db/schema";

type Db = ReturnType<typeof getDb>;

// Service token for the machine endpoints (renderer plan API, XMLTV). Stored
// with the runtime settings, never in the config export.
const KEY = "renderToken";

export function getServiceToken(db: Db = getDb()): string {
  const row = db.select().from(settings).where(eq(settings.key, KEY)).get();
  if (row) return JSON.parse(row.value) as string;
  return rotateServiceToken(db);
}

export function rotateServiceToken(db: Db = getDb()): string {
  const token = crypto.randomBytes(24).toString("base64url");
  const value = JSON.stringify(token);
  db.insert(settings)
    .values({ key: KEY, value, updatedAt: new Date().toISOString() })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date().toISOString() } })
    .run();
  return token;
}

/** `Authorization: Bearer <token>` or `?token=<token>` (XMLTV clients can only send a URL). */
export function checkServiceToken(req: Request, db: Db = getDb()): boolean {
  const header = req.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : (new URL(req.url).searchParams.get("token") ?? "");
  const expected = getServiceToken(db);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const unauthorized = () => Response.json({ error: "unauthorized" }, { status: 401 });
