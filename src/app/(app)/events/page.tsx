import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { refreshNow } from "@/planner/actions";
import type { ResolvedEvent } from "@/events/classify";
import { resolveEvents } from "@/events/resolve";
import { Code, Flash, Hidden, Loading, Notice, Page, Submit } from "@/app/ui";
import { EVENTS_TABS } from "@/app/(app)/sections";

export default function EventsPage({ searchParams }: PageProps<"/events">) {
  return (
    <Page
      title="Events"
      tabs={EVENTS_TABS}
      intro={
        <>
          Found automatically in vlrggapi and classified by the <Link href="/events/rules" className="underline">rules</Link>.
          An event goes live when its tier is high enough and its region has an official{" "}
          <Link href="/broadcasts" className="underline">broadcast</Link>. Open an event to correct it by hand.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

const ago = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

async function Body({ searchParams }: Pick<PageProps<"/events">, "searchParams">) {
  await requireUser();
  const { saved, error, all } = await searchParams;
  const { events, refresh } = await resolveEvents();
  const live = events.filter((e) => e.live);
  const vct = events.filter((e) => !e.live && e.included);
  const other = events.filter((e) => !e.included);
  const shown = all ? events : [...live, ...vct];

  return (
    <>
      <Flash saved={saved} error={error} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          <strong>{live.length}</strong> live · {vct.length} VCT not live · {other.length} other
          {refresh && (
            <span className="text-zinc-500">
              {" "}
              · {refresh.ok ? "refreshed" : "last attempt failed"} {ago(refresh.at)}
            </span>
          )}
        </p>
        <div className="flex items-center gap-3">
          <Link href={all ? "/events" : "/events?all=1"} className="text-sm text-zinc-600 underline dark:text-zinc-400">
            {all ? "Hide non-VCT events" : `Show all ${events.length}`}
          </Link>
          <form action={refreshNow}>
            <Hidden name="back" value="/events" />
            <Submit tone="quiet">Refresh from vlrggapi</Submit>
          </form>
        </div>
      </div>
      {refresh && !refresh.ok && (
        <Notice tone="warn">
          vlrggapi didn&apos;t answer ({refresh.error}). Showing the last list it returned. Check the URL under Settings.
        </Notice>
      )}
      {events.length === 0 && <Notice tone="warn">No events yet: vlrggapi hasn&apos;t been reached.</Notice>}

      {shown.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800">
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-left text-zinc-500 dark:bg-zinc-900">
              <tr>
                <th className="px-3 py-2 font-medium">Event</th>
                <th className="px-3 py-2 font-medium">Dates</th>
                <th className="px-3 py-2 font-medium">Tier</th>
                <th className="px-3 py-2 font-medium">Region</th>
                <th className="px-3 py-2 font-medium">Decision</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {shown.map((e) => (
                <Row key={e.vlrEventId} e={e} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Row({ e }: { e: ResolvedEvent }) {
  const tone = e.live ? "text-green-700 dark:text-green-400" : e.included ? "text-amber-700 dark:text-amber-400" : "text-zinc-500";
  return (
    <tr className={e.included ? "" : "opacity-60"}>
      <td className="px-3 py-2">
        <Link href={`/events/${e.vlrEventId}`} className="font-medium hover:underline">
          {e.title}
        </Link>
        {e.overridden && <span className="ml-2 rounded bg-zinc-200 px-1.5 text-xs dark:bg-zinc-800">override</span>}
        <div className="text-xs text-zinc-500">
          <Code>{e.vlrEventId}</Code> {e.vlrTitle !== e.title && e.vlrTitle}
        </div>
      </td>
      <td className="whitespace-nowrap px-3 py-2 text-zinc-600 dark:text-zinc-400">
        {e.dates ?? "—"}
        <div className="text-xs text-zinc-500">{e.status}</div>
      </td>
      <td className="px-3 py-2">{e.tier ? `T${e.tier}` : "—"}</td>
      <td className="px-3 py-2">{e.scopeName ?? "—"}</td>
      <td className={`px-3 py-2 ${tone}`}>{e.reason}</td>
    </tr>
  );
}
