import { Suspense } from "react";
import { changePassword } from "@/auth/actions";
import { requireUser } from "@/auth/dal";
import { getDbStatus } from "@/db/status";
import { Facts, Field, Loading, Notice, Page, PASSWORD_ERRORS, Section, Submit } from "@/app/ui";

export default function AccountPage({ searchParams }: PageProps<"/account">) {
  return (
    <Page title="Account">
      <Suspense fallback={<Loading />}>
        <PasswordForm searchParams={searchParams} />
        <About />
      </Suspense>
    </Page>
  );
}

async function PasswordForm({ searchParams }: Pick<PageProps<"/account">, "searchParams">) {
  const me = await requireUser();
  const { error, saved } = await searchParams;
  const err = typeof error === "string" ? error : undefined;
  return (
    <Section title="Change password" intro={`Signed in as ${me.username}.`}>
      {saved && <Notice tone="ok">Password changed. Other browsers were signed out.</Notice>}
      {err && <Notice tone="error">{PASSWORD_ERRORS[err] ?? "Something went wrong."}</Notice>}
      <form action={changePassword} className="flex max-w-sm flex-col gap-3">
        <input type="hidden" name="username" value={me.username} autoComplete="username" />
        <Field label="Current password" name="current" type="password" autoComplete="current-password" />
        <Field label="New password (10+ characters)" name="password" type="password" autoComplete="new-password" />
        <Field label="Confirm new password" name="confirm" type="password" autoComplete="new-password" />
        <div>
          <Submit>Change password</Submit>
        </div>
      </form>
    </Section>
  );
}

/** This install: what's running and where its data is. */
async function About() {
  await requireUser();
  const db = getDbStatus();
  return (
    <Section title="About this install">
      <Facts
        items={[
          ["Version", <span key="v" className="font-mono">{process.env.TESN_VERSION}</span>],
          [
            "Build",
            `${process.env.TESN_CHANNEL}${process.env.TESN_BRANCH ? ` · ${process.env.TESN_BRANCH}` : ""} · built ${process.env.TESN_BUILT_AT}`,
          ],
          [
            "Database",
            <span key="d" className="break-all font-mono">
              {db.ok ? `${db.path} · ${db.migrations} migration(s)` : `error: ${db.error}`}
            </span>,
          ],
        ]}
      />
    </Section>
  );
}
