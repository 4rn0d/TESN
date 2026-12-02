import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { connection } from "next/server";
import { and, eq, gt, lte } from "drizzle-orm";
import { getDb } from "@/db";
import { session, user } from "@/db/schema";
import { SESSION_COOKIE } from "./constants";

const SESSION_DAYS = 30;

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

// Secure cookies when served over HTTPS (netbird-traefik sets X-Forwarded-Proto).
// TESN_COOKIE_SECURE=true|false overrides the detection.
async function isSecure(): Promise<boolean> {
  const forced = process.env.TESN_COOKIE_SECURE;
  if (forced) return forced === "true";
  return (await headers()).get("x-forwarded-proto") === "https";
}

export async function startSession(userId: number, method = "password") {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  getDb()
    .insert(session)
    .values({ id: hashToken(token), userId, method, expiresAt: expires.toISOString() })
    .run();
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: await isSecure(),
    path: "/",
    expires,
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) getDb().delete(session).where(eq(session.id, hashToken(token))).run();
  jar.delete(SESSION_COOKIE);
}

export type SessionUser = { id: number; username: string };

export async function readSessionUser(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  await connection(); // the expiry check reads the clock: request time only
  const row = getDb()
    .select({ id: user.id, username: user.username })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(and(eq(session.id, hashToken(token)), gt(session.expiresAt, new Date().toISOString())))
    .get();
  return row ?? null;
}

export function deleteUserSessions(userId: number) {
  getDb().delete(session).where(eq(session.userId, userId)).run();
}

export function purgeExpiredSessions() {
  getDb().delete(session).where(lte(session.expiresAt, new Date().toISOString())).run();
}
