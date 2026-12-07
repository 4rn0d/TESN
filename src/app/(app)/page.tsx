import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { allFeeds } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { getDbStatus } from "@/db/status";
import { resolveEvents } from "@/events/resolve";
import { Badge, List, ListRow, Loading, Notice, Page, Section } from "../ui";
import { carriedBy, feedEntries } from "./feeds";

export default function Overview() {
  return (
    <Page title="Overview" intro="What TESN Control knows about the network.">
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

  // what blocks something from airing, each with where to fix it
  const todo: { href: string; text: string }[] = [
    ...feedEntries(doc)
      .filter((e) => !e.feed.relaySearch)
      .map((e) => ({ href: `/broadcasts/${e.feed.liveKey}`, text: `${e.title} has no relay yet, so no channel can air it` })),
    ...feedEntries(doc)
      .filter((e) => e.feed.relaySearch && carriedBy(doc, e.feed.liveKey).length === 0)
      .map((e) => ({ href: `/broadcasts/${e.feed.liveKey}`, text: `${e.title} isn't on any channel` })),
    ...doc.regions.flatMap((r) => {
      const n = events.filter((e) => e.region === r.key && e.waitingForBroadcast).length;
      return n ? [{ href: `/regions/${r.key}`, text: `${n} ${r.name} event(s) would go live but ${r.name} has no broadcast` }] : [];
    }),
    ...doc.channels
      .filter((c) => c.dayparts.length === 0)
      .map((c) => ({ href: `/channels/${c.number}`, text: `Channel ${c.number} has an empty day grid` })),
    ...(!doc.settings.dispatcharrUrl || !doc.settings.remoteStreamsDir
      ? [{ href: "/settings", text: "Dispatcharr URL or remote streams folder not set: relays can't be written" }]
      : []),
  ];

  const stats: [string, number, string][] = [
    ["Events going live", live.length, "/events"],
    ["Broadcasts", feeds.length, "/regions"],
    ["Channels", doc.channels.length, "/channels"],
    ["Event overrides", doc.eventOverrides.length, "/events"],
  ];

  return (
    <>
      {unconfigured && (
        <Notice tone="warn">
          No broadcasts or channels yet. <Link href="/config" className="underline">Import</Link> the sample or an
          export, or start with the <Link href="/regions" className="underline">broadcasts</Link>.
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

      {todo.length > 0 && (
        <Section title="Needs attention" intro="Each of these keeps something from airing.">
          <List>
            {todo.map((t, i) => (
              <ListRow key={i} href={t.href} title={<span className="font-normal">{t.text}</span>} />
            ))}
          </List>
        </Section>
      )}

      {live.length > 0 && (
        <Section title="Live events">
          <List>
            {live.map((e) => (
              <ListRow
                key={e.vlrEventId}
                href={`/events/${e.vlrEventId}`}
                title={e.title}
                meta={[`T${e.tier}`, e.scopeName, e.dates].filter(Boolean).join(" · ")}
                badges={e.feeds.map((f) => (
                  <Badge key={f.liveKey}>{f.liveKey}</Badge>
                ))}
              />
            ))}
          </List>
        </Section>
      )}

      {doc.channels.length > 0 && (
        <Section title="Channels">
          <List>
            {doc.channels.map((c) => (
              <ListRow
                key={c.number}
                href={`/channels/${c.number}`}
                title={`${c.number} · ${c.name}`}
                meta={`${c.liveKeys.length} live broadcast(s) · ${c.dayparts.length} dayparts`}
                badges={<Badge>{c.role === "vct" ? "VCT channel" : "Main Event"}</Badge>}
              />
            ))}
          </List>
        </Section>
      )}

      <Section title="System">
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-zinc-500">Signed in as</dt>
          <dd>{me.username}</dd>
          <dt className="text-zinc-500">Version</dt>
          <dd className="font-mono">{process.env.TESN_VERSION}</dd>
          <dt className="text-zinc-500">Build</dt>
          <dd>
            {process.env.TESN_CHANNEL}
            {process.env.TESN_BRANCH ? ` · ${process.env.TESN_BRANCH}` : ""} · built {process.env.TESN_BUILT_AT}
          </dd>
          <dt className="text-zinc-500">Database</dt>
          <dd className="font-mono break-all">
            {db.ok ? `${db.path} · ${db.migrations} migration(s)` : `error: ${db.error}`}
          </dd>
        </dl>
      </Section>
    </>
  );
}
