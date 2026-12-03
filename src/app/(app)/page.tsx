import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { allFeeds } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { getDbStatus } from "@/db/status";
import { resolveEvents } from "@/events/resolve";
import { Loading, Notice, Page, Section } from "../ui";

export default function Overview() {
  return (
    <Page title="Overview" intro="What TESN Control knows about the network. Planning arrives in P2.">
      <Suspense fallback={<Loading />}>
        <Body />
      </Suspense>
    </Page>
  );
}

async function Body() {
  const me = await requireUser();
  const doc = loadConfig();
  const db = getDbStatus();
  const { events, refresh } = await resolveEvents();
  const live = events.filter((e) => e.live);
  const feeds = allFeeds(doc);
  const unconfigured = doc.channels.length === 0 && feeds.length === 0;

  const stats: [string, number, string][] = [
    ["Events going live", live.length, "/events"],
    ["Official broadcasts", feeds.length, "/regions"],
    ["Channels", doc.channels.length, "/channels"],
    ["Event overrides", doc.eventOverrides.length, "/events"],
  ];

  return (
    <>
      {unconfigured && (
        <Notice tone="warn">
          No broadcasts or channels yet. <Link href="/config" className="underline">Import</Link> the sample or an
          export, or start with the <Link href="/regions" className="underline">official broadcasts</Link>.
        </Notice>
      )}
      {refresh && !refresh.ok && (
        <Notice tone="warn">
          vlrggapi unreachable ({refresh.error}): events are from the last successful refresh.
        </Notice>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {stats.map(([label, n, href]) => (
          <Link
            key={label}
            href={href}
            className="rounded-xl border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <p className="text-2xl font-semibold tabular-nums">{n}</p>
            <p className="text-sm text-zinc-500">{label}</p>
          </Link>
        ))}
      </div>

      {live.length > 0 && (
        <Section title="Live events">
          <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            {live.map((e) => (
              <li key={e.vlrEventId} className="flex flex-wrap items-baseline gap-x-3 py-2">
                <Link href={`/events/${e.vlrEventId}`} className="font-medium hover:underline">
                  {e.title}
                </Link>
                <span className="text-zinc-500">
                  T{e.tier} · {e.regionName} · {e.dates} · {e.feeds.map((f) => f.liveKey).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {doc.channels.length > 0 && (
        <Section title="Channels">
          <ul className="divide-y divide-zinc-200 text-sm dark:divide-zinc-800">
            {doc.channels.map((c) => (
              <li key={c.number} className="flex items-baseline gap-3 py-2">
                <Link href={`/channels/${c.number}`} className="font-medium hover:underline">
                  {c.number} · {c.name}
                </Link>
                <span className="text-zinc-500">
                  {c.role === "vct" ? "VCT channel" : "Main Event"} · {c.liveKeys.length} feed(s) ·{" "}
                  {c.dayparts.length} daypart(s)
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="System">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-zinc-500">Signed in as</dt>
          <dd>{me.username}</dd>
          <dt className="text-zinc-500">Version</dt>
          <dd className="font-mono">{process.env.TESN_VERSION ?? "dev"}</dd>
          <dt className="text-zinc-500">Database</dt>
          <dd className="font-mono break-all">
            {db.ok ? `${db.path} · ${db.migrations} migration(s)` : `error: ${db.error}`}
          </dd>
        </dl>
      </Section>
    </>
  );
}
