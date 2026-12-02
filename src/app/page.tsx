import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/auth/actions";
import { requireUser } from "@/auth/dal";
import { getDbStatus } from "@/db/status";

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-16 font-sans">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">TESN Control</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          P0 foundations. Config editors arrive in P1.
        </p>
      </header>
      <Suspense fallback={<p className="text-zinc-500">Checking status…</p>}>
        <Status />
      </Suspense>
    </main>
  );
}

async function Status() {
  const me = await requireUser();
  const db = getDbStatus();

  const rows: [string, string][] = [
    ["Signed in as", me.username],
    ["Version", process.env.TESN_VERSION ?? "dev"],
    ["Database", db.path],
    ...(db.ok
      ? ([
          ["Migrations applied", String(db.migrations)],
          ["Last migration", db.lastMigrationAt ?? "none"],
        ] as [string, string][])
      : ([["Database error", db.error]] as [string, string][])),
  ];

  return (
    <>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-zinc-500">{k}</dt>
            <dd className="font-mono break-all">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex gap-4 text-sm">
        <Link href="/account" className="text-zinc-600 hover:underline dark:text-zinc-400">
          Change password
        </Link>
        <form action={logout}>
          <button type="submit" className="text-zinc-600 hover:underline dark:text-zinc-400">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}
