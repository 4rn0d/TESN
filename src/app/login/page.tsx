import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { login } from "@/auth/actions";
import { hasAnyUser, safeNext } from "@/auth/dal";
import { Card, Field, Notice, Submit } from "../ui";

type Search = Promise<{ error?: string; next?: string }>;

export default function LoginPage({ searchParams }: { searchParams: Search }) {
  return (
    <Card title="Sign in">
      <Suspense>
        <LoginForm searchParams={searchParams} />
      </Suspense>
    </Card>
  );
}

async function LoginForm({ searchParams }: { searchParams: Search }) {
  await connection();
  if (!hasAnyUser()) redirect("/setup");
  const { error, next } = await searchParams;
  return (
    <form action={login} className="flex flex-col gap-3">
      {error && <Notice tone="error">Wrong username or password.</Notice>}
      <input type="hidden" name="next" value={safeNext(next)} />
      <Field label="Username" name="username" autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <Submit>Sign in</Submit>
    </form>
  );
}
