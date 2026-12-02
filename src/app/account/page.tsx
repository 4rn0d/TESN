import Link from "next/link";
import { Suspense } from "react";
import { changePassword } from "@/auth/actions";
import { requireUser } from "@/auth/dal";
import { Card, Field, Notice, PASSWORD_ERRORS, Submit } from "../ui";

type Search = Promise<{ error?: string; saved?: string }>;

export default function AccountPage({ searchParams }: { searchParams: Search }) {
  return (
    <Card title="Change password">
      <Suspense>
        <PasswordForm searchParams={searchParams} />
      </Suspense>
      <Link href="/" className="mt-4 block text-sm text-zinc-500 hover:underline">
        ← Back
      </Link>
    </Card>
  );
}

async function PasswordForm({ searchParams }: { searchParams: Search }) {
  const me = await requireUser();
  const { error, saved } = await searchParams;
  return (
    <form action={changePassword} className="flex flex-col gap-3">
      {saved && <Notice tone="ok">Password changed. Other browsers were signed out.</Notice>}
      {error && <Notice tone="error">{PASSWORD_ERRORS[error] ?? "Something went wrong."}</Notice>}
      <input type="hidden" name="username" value={me.username} autoComplete="username" />
      <Field label="Current password" name="current" type="password" autoComplete="current-password" />
      <Field label="New password (10+ characters)" name="password" type="password" autoComplete="new-password" />
      <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" />
      <Submit>Change password</Submit>
    </form>
  );
}
