import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { allFeeds, type ConfigDoc } from "@/config/schema";
import type { ResolvedEvent } from "@/events/classify";
import { currentPlan } from "@/planner/current";
import { refreshNow } from "@/planner/actions";
import { DAY, HOUR, hhmm, midnight } from "@/planner/time";
import type { Segment } from "@/planner/types";
import { ersatztvApiKey } from "@/runtime/api-key";
import { recentJobs } from "@/runtime/jobs";
import { renderedChannels } from "@/runtime/plan-service";
import { Badge, Flash, Hidden, List, ListRow, Loading, Notice, Page, Section, Submit } from "../ui";
import { carriedBy, feedEntries } from "./feeds";
import { DayStrip, KIND_STYLE } from "./timeline/strip";

export default function Overview({ searchParams }: PageProps<"/">) {
  return (
    <Page
      title="Overview"
      intro="What's on air, what's next, and what needs fixing."
      actions={
        <form action={refreshNow}>
          <Hidden name="back" value="/" />
          <Submit tone="quiet">Refresh from vlrggapi</Submit>
        </form>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("en-CA", { dateStyle: "short", timeStyle: "short", hour12: false });

/** What blocks something from airing, each with where to fix it. */
function needsAttention(doc: ConfigDoc, events: ResolvedEvent[]) {
  const failed = recentJobs(20).filter((j) => !j.ok && Date.now() - Date.parse(j.startedAt) < DAY);
  return [
    ...feedEntries(doc)
      .filter((e) => !e.feed.relaySearch)
      .map((e) => ({ href: `/broadcasts/${e.feed.liveKey}`, text: `${e.title} has no relay yet, so no channel can air it` })),
    ...feedEntries(doc)
      .filter((e) => e.feed.relaySearch && carriedBy(doc, e.feed.liveKey).length === 0)
      .map((e) => ({ href: `/broadcasts/${e.feed.liveKey}`, text: `${e.title} isn't on any channel` })),
    ...doc.regions.flatMap((r) => {
      const n = events.filter((e) => e.region === r.key && e.waitingForBroadcast).length;
      return n
        ? [{ href: `/broadcasts/regions/${r.key}`, text: `${n} ${r.name} event(s) would go live but ${r.name} has no broadcast` }]
        : [];
    }),
    ...doc.channels
      .filter((c) => c.dayparts.length === 0)
      .map((c) => ({ href: `/channels/${c.number}/schedule`, text: `Channel ${c.number} has an empty day grid` })),
    ...(!doc.settings.dispatcharrUrl || !doc.settings.remoteStreamsDir
      ? [{ href: "/settings", text: "Dispatcharr URL or remote streams folder not set: relays can't be written" }]
      : []),
    ...(doc.channels.length && !ersatztvApiKey().key
      ? [{ href: "/ersatztv/setup#api-key", text: "No ErsatzTV API key: playouts can't be reset when a plan changes or a match ends early" }]
      : []),
    ...(failed.length
      ? [{ href: "/ersatztv", text: `${failed.length} worker job(s) failed in the last 24 h, last: ${failed[0].job} at ${when(failed[0].startedAt)}` }]
      : []),
  ];
}

async function Body({ searchParams }: Pick<PageProps<"/">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const { doc, plan, events, eventsRefresh } = await currentPlan(1);
  const live = events.filter((e) => e.live);
  const unconfigured = doc.channels.length === 0 && allFeeds(doc).length === 0;
  const todo = needsAttention(doc, events);
  const rendered = new Set(renderedChannels().map((r) => r.number));
  const jobs = recentJobs(6);

  return (
    <>
      <Flash saved={saved} error={error} />
      {unconfigured && (
        <Notice tone="warn">
          No broadcasts or channels yet. <Link href="/settings/import" className="underline">Import</Link> the sample or
          an export, or start with the <Link href="/broadcasts" className="underline">broadcasts</Link>.
        </Notice>
      )}
      {eventsRefresh && !eventsRefresh.ok && (
        <Notice tone="warn">vlrggapi unreachable ({eventsRefresh.error}): events are from the last successful refresh.</Notice>
      )}

      {todo.length > 0 && (
        <section className="rounded-xl border border-amber-300 bg-amber-50/60 p-5 dark:border-amber-900 dark:bg-amber-950/30">
          <h2 className="font-semibold text-amber-950 dark:text-amber-200">Needs attention</h2>
          <p className="mb-3 mt-0.5 text-sm text-amber-900/80 dark:text-amber-200/70">Each of these keeps something from airing.</p>
          <List>
            {todo.map((t, i) => (
              <ListRow key={i} href={t.href} title={<span className="font-normal">{t.text}</span>} />
            ))}
          </List>
        </section>
      )}

      {plan.channels.length > 0 && (
        <div className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between">
            <h2 className="font-semibold">On air</h2>
            <Link href="/timeline" className="text-sm text-zinc-500 hover:underline">
              Next 3 days →
            </Link>
          </div>
          <div className="grid gap-3 lg:grid-cols-2">
            {plan.channels.map((c) => (
              <OnAir
                key={c.channel.number}
                number={c.channel.number}
                name={c.channel.name}
                role={c.channel.role}
                renderer={rendered.has(c.channel.number)}
                segments={c.segments}
                now={plan.from}
              />
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="Live events"
          intro="Events whose tier and region put them on air."
          actions={
            <Link href="/events" className="whitespace-nowrap text-sm text-zinc-500 hover:underline">
              All events →
            </Link>
          }
        >
          <List empty="No event is live right now.">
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

        <Section
          title="Worker"
          intro="The last things the worker did."
          actions={
            <Link href="/ersatztv" className="whitespace-nowrap text-sm text-zinc-500 hover:underline">
              Job log →
            </Link>
          }
        >
          <List empty="Nothing yet.">
            {jobs.map((j) => (
              <div key={j.id} className="flex items-start gap-3 px-4 py-2 text-sm">
                <span className="w-28 shrink-0 tabular-nums text-zinc-500">{when(j.startedAt)}</span>
                <span className="shrink-0">{j.ok ? <Badge tone="ok">{j.job}</Badge> : <Badge tone="error">{j.job} failed</Badge>}</span>
                <span className="min-w-0 truncate text-zinc-600 dark:text-zinc-400" title={j.message}>
                  {j.message}
                </span>
              </div>
            ))}
          </List>
        </Section>
      </div>
    </>
  );
}

const labelOf = (s: Segment) => (s.kind === "daypart" ? `${s.label} · ${s.content}` : s.label);

/** One channel: what plays now (with how far in), what follows, and today as a strip. */
function OnAir({
  number,
  name,
  role,
  renderer,
  segments,
  now,
}: {
  number: string;
  name: string;
  role: string;
  renderer: boolean;
  segments: Segment[];
  now: number;
}) {
  const current = segments.find((s) => s.start <= now && now < s.end && s.kind !== "filler");
  const next = segments.filter((s) => s.start >= (current?.end ?? now) && s.kind !== "filler").slice(0, 3);
  const pct = current ? Math.round(((now - current.start) / (current.end - current.start)) * 100) : 0;
  // the broadcast day holding now, from 06:00 as on the Timeline
  let dayStart = midnight(now) + 6 * HOUR;
  if (dayStart > now) dayStart -= DAY;
  const isLive = current?.kind === "live";

  return (
    <Link
      href={`/channels/${number}`}
      className={`flex flex-col gap-3 rounded-xl border bg-white p-4 shadow-xs hover:border-zinc-400 dark:bg-zinc-950 dark:hover:border-zinc-600 ${
        isLive ? "border-red-300 dark:border-red-900" : "border-zinc-200 dark:border-zinc-800"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="font-mono text-sm text-zinc-500">{number}</span>
          <span className="truncate font-medium">{name}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {isLive && <Badge tone="error">● live</Badge>}
          <Badge>{role === "vct" ? "VCT" : "Main Event"}</Badge>
          {!renderer && <Badge tone="warn">no renderer</Badge>}
        </div>
      </div>

      <div>
        <p className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">Now</p>
        {current ? (
          <>
            <div className="mt-0.5 flex items-baseline justify-between gap-3">
              <span className="truncate font-medium">{labelOf(current)}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-zinc-500">
                {hhmm(current.start)} → {hhmm(current.end)}
                {current.estimated ? " ~" : ""}
              </span>
            </div>
            <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
              <div className={`h-full ${KIND_STYLE[current.kind].cls}`} style={{ width: `${pct}%` }} />
            </div>
          </>
        ) : (
          <p className="mt-0.5 text-sm text-zinc-500">Nothing planned</p>
        )}
      </div>

      {next.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {next.map((s, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className="w-11 shrink-0 font-mono text-xs tabular-nums text-zinc-500">{hhmm(s.start)}</span>
              <span className={`h-2 w-2 shrink-0 rounded-full ${KIND_STYLE[s.kind].cls}`} aria-hidden />
              <span className="truncate text-zinc-700 dark:text-zinc-300">
                {s.kind === "live" ? "LIVE · " : ""}
                {labelOf(s)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <DayStrip segments={segments} dayStart={dayStart} now={now} />
    </Link>
  );
}
