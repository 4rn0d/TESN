import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { refreshNow } from "@/planner/actions";
import { currentPlan } from "@/planner/current";
import { DAY, HOUR, hhmm, midnight, parts } from "@/planner/time";
import type { Game, Placement, SegmentKind } from "@/planner/types";
import { gameLine, gameState } from "@/planner/describe";
import { Badge, Flash, Hidden, List, Loading, Notice, Page, Section, Submit } from "@/app/ui";
import { DayStrip, Legend } from "./strip";

export default function TimelinePage({ searchParams }: PageProps<"/timeline">) {
  return (
    <Page
      title="Timeline"
      intro="What each channel plays over the next 3 days, planned from vlrggapi and the config. Only channels on the renderer (ErsatzTV → Status) actually follow it."
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayLabel = (wall: number) => {
  const p = parts(wall);
  return `${DAYS[p.dow]} ${MONTHS[p.mo - 1]} ${p.d}`;
};
const ago = (iso: string | null) => {
  if (!iso) return "never";
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return min < 1 ? "just now" : min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
};

async function Body({ searchParams }: Pick<PageProps<"/timeline">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const { plan, matches, events } = await currentPlan();
  const live = events.filter((e) => e.live);
  const { status } = matches;

  return (
    <>
      <Flash saved={saved} error={error} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {live.length} live event(s) · {matches.count} match(es), {matches.withDetails} with stream lists · lists
          refreshed {ago(matches.listedAt)}
          {status.running && (
            <span className="text-sky-700 dark:text-sky-400">
              {" "}
              · fetching stream lists {status.done}/{status.total}
            </span>
          )}
        </p>
        <form action={refreshNow}>
          <Hidden name="back" value="/timeline" />
          <Submit tone="quiet">Refresh from vlrggapi</Submit>
        </form>
      </div>
      {status.error && !status.running && <Notice tone="warn">Last match refresh: {status.error}</Notice>}
      {live.length === 0 && (
        <Notice tone="warn">
          No event goes live, so there is nothing but the day grid. See <Link href="/events" className="underline">Events</Link>.
        </Notice>
      )}

      {plan.channels.map((c) => {
        const dayStart = Math.min(6, ...c.channel.dayparts.map((d) => d.start));
        // broadcast days: from dayStart, starting with the one containing now
        let first = midnight(plan.from) + dayStart * HOUR;
        if (first > plan.from) first -= DAY;
        const days = Array.from({ length: 4 }, (_, i) => first + i * DAY).filter((d) => d < plan.to);
        const kinds = new Set<SegmentKind>(c.segments.map((s) => s.kind));
        return (
          <Section
            key={c.channel.number}
            title={
              <Link href={`/channels/${c.channel.number}`} className="hover:underline">
                {c.channel.number} · {c.channel.name}
              </Link>
            }
            actions={<Badge>{c.channel.role === "vct" ? "VCT channel" : "Main Event"}</Badge>}
          >
            <div className="flex flex-col gap-3">
              {days.map((d) => (
                <div key={d} className="grid grid-cols-[5.5rem_1fr] items-start gap-3">
                  <span className="pt-2 text-sm text-zinc-600 dark:text-zinc-400">{dayLabel(d)}</span>
                  <DayStrip segments={c.segments} dayStart={d} now={plan.from} />
                </div>
              ))}
              <Legend kinds={kinds} />
              <div className="mt-2">
                <h3 className="text-sm font-medium">Live</h3>
                <p className="mb-2 text-xs text-zinc-500">
                  A block runs from the pre-show before its first match to the last match&apos;s best-of length plus the
                  overrun buffer, on quarter-hours (Settings → Live block timing).
                </p>
                <List empty="No live block in the next 3 days.">
                  {c.placements
                    .filter((p) => p.end > plan.from && p.start < plan.to)
                    .map((p, i) => (
                      <LiveRow key={i} p={p} />
                    ))}
                </List>
              </div>
            </div>
          </Section>
        );
      })}
    </>
  );
}

function GameLine({ g }: { g: Game }) {
  const state = gameState(g);
  return (
    <li className="flex flex-wrap items-center gap-x-2">
      <span className="font-mono text-xs tabular-nums text-zinc-500">{hhmm(g.start)}</span>
      <span>{gameLine(g)}</span>
      {state === "live" && <Badge tone="error">● live</Badge>}
      {state === "done" && <Badge>done</Badge>}
      {!g.streamsKnown && <Badge tone="warn">streams not listed yet: assumed official</Badge>}
    </li>
  );
}

function LiveRow({ p }: { p: Placement }) {
  const b = p.block;
  return (
    <details className="group bg-white dark:bg-zinc-950">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-90">
          ›
        </span>
        <span className="font-mono text-sm tabular-nums">
          {dayLabel(p.start)} {hhmm(p.start)} → {hhmm(p.end)}
        </span>
        <span className="font-medium">{p.title}</span>
        <Badge>{b.key}</Badge>
        <span className="text-sm text-zinc-500">{b.games.length} match(es)</span>
        {b.games.some((g) => gameState(g) === "live") && <Badge tone="error">● live</Badge>}
        {b.games.some((g) => !g.streamsKnown) && <Badge tone="warn">streams unknown</Badge>}
      </summary>
      <div className="border-t border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800">
        {p.start !== b.start || p.end !== b.end ? (
          <p className="mb-2 text-xs text-zinc-500">
            The whole block runs {hhmm(b.start)} → {hhmm(b.end)}; this channel airs part of it.
          </p>
        ) : null}
        <ul className="flex flex-col gap-1">
          {b.games.map((g) => (
            <GameLine key={g.match.id} g={g} />
          ))}
        </ul>
        {b.also.length > 0 && (
          <>
            <p className="mb-1 mt-3 text-xs text-zinc-500">Also today, not on this feed:</p>
            <ul className="flex flex-col gap-1 opacity-70">
              {b.also.map((g) => (
                <GameLine key={g.match.id} g={g} />
              ))}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}
