"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { user } from "@/db/schema";
import { hasAnyUser, requireUser, safeNext } from "./dal";
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from "./password";
import { deleteUserSessions, endSession, startSession } from "./session";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

export async function login(form: FormData) {
  const username = str(form, "username").trim();
  const password = str(form, "password");
  const next = safeNext(form.get("next"));
  const row = getDb().select().from(user).where(eq(user.username, username)).get();
  const ok = !!row?.passwordHash && (await verifyPassword(password, row.passwordHash));
  if (!ok || !row) {
    await new Promise((r) => setTimeout(r, 750)); // slow down guessing
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }
  await startSession(row.id);
  redirect(next);
}

export async function logout() {
  await endSession();
  redirect("/login");
}

export async function setup(form: FormData) {
  if (hasAnyUser()) redirect("/login");
  const username = str(form, "username").trim();
  const password = str(form, "password");
  if (!username) redirect("/setup?error=username");
  if (password.length < MIN_PASSWORD_LENGTH) redirect("/setup?error=short");
  if (password !== str(form, "confirm")) redirect("/setup?error=match");
  const created = getDb()
    .insert(user)
    .values({ username, passwordHash: await hashPassword(password) })
    .returning({ id: user.id })
    .get();
  await startSession(created.id);
  redirect("/");
}

export async function changePassword(form: FormData) {
  const me = await requireUser();
  const row = getDb().select().from(user).where(eq(user.id, me.id)).get();
  const current = str(form, "current");
  const next = str(form, "password");
  if (!row?.passwordHash || !(await verifyPassword(current, row.passwordHash)))
    redirect("/account?error=current");
  if (next.length < MIN_PASSWORD_LENGTH) redirect("/account?error=short");
  if (next !== str(form, "confirm")) redirect("/account?error=match");
  getDb()
    .update(user)
    .set({ passwordHash: await hashPassword(next) })
    .where(eq(user.id, me.id))
    .run();
  deleteUserSessions(me.id); // signs out other browsers
  await startSession(me.id);
  redirect("/account?saved=1");
}
