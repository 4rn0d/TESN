import "server-only";
import { redirect } from "next/navigation";
import { count } from "drizzle-orm";
import { getDb } from "@/db";
import { user } from "@/db/schema";
import { readSessionUser, type SessionUser } from "./session";

// Every page, Server Action and API route checks access here; the proxy only
// does a cheap cookie-presence redirect.
export async function requireUser(): Promise<SessionUser> {
  const u = await readSessionUser();
  if (!u) redirect("/login");
  return u;
}

export function hasAnyUser(): boolean {
  return (getDb().select({ n: count() }).from(user).get()?.n ?? 0) > 0;
}

export function safeNext(next: unknown): string {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}
