import { count } from "drizzle-orm";
import { getDb } from "@/db";
import { user } from "@/db/schema";
import { hashPassword, MIN_PASSWORD_LENGTH } from "./password";
import { purgeExpiredSessions } from "./session";

// Optional: create the first account from env on start, so a fresh deploy is
// never left open at /setup. Ignored once any account exists.
export async function bootstrapAuth() {
  purgeExpiredSessions();
  const username = process.env.TESN_ADMIN_USERNAME?.trim();
  const password = process.env.TESN_ADMIN_PASSWORD;
  if (!username || !password) return;
  const existing = getDb().select({ n: count() }).from(user).get()?.n ?? 0;
  if (existing > 0) return;
  if (password.length < MIN_PASSWORD_LENGTH) {
    console.warn(`[tesn] TESN_ADMIN_PASSWORD is shorter than ${MIN_PASSWORD_LENGTH}; account not created`);
    return;
  }
  getDb().insert(user).values({ username, passwordHash: await hashPassword(password) }).run();
  console.log(`[tesn] created account "${username}" from TESN_ADMIN_USERNAME`);
}
