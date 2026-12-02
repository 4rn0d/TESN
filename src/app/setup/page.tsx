import { Suspense } from "react";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { setup } from "@/auth/actions";
import { hasAnyUser } from "@/auth/dal";
import { Card, Field, Notice, PASSWORD_ERRORS, Submit } from "../ui";

type Search = Promise<{ error?: string }>;

// Only reachable while no account exists; afterwards it sends you to /login.
export default function SetupPage({ searchParams }: { searchParams: Search }) {
  return (
    <Card title="Create the admin account">
      <Suspense>
        <SetupForm searchParams={searchParams} />
      </Suspense>
    </Card>
  );
}

async function SetupForm({ searchParams }: { searchParams: Search }) {
  await connection();
  if (hasAnyUser()) redirect("/login");
  const { error } = await searchParams;
  return (
    <form action={setup} className="flex flex-col gap-3">
      {error && <Notice tone="error">{PASSWORD_ERRORS[error] ?? "Something went wrong."}</Notice>}
      <Field label="Username" name="username" autoComplete="username" />
      <Field label="Password (10+ characters)" name="password" type="password" autoComplete="new-password" />
      <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" />
      <Submit>Create account</Submit>
    </form>
  );
}
