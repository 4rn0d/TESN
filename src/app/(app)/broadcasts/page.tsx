import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { moveRegion, saveRegion } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { Badge, Disclosure, Flash, List, Loading, Page, Section } from "@/app/ui";
import { FeedRow } from "@/app/(app)/feed-row";
import { carriedBy, feedEntries } from "@/app/(app)/feeds";
import { MoveButtons } from "@/app/(app)/feed-form";
import { RegionForm } from "@/app/(app)/broadcasts/region-form";

export default function BroadcastsPage({ searchParams }: PageProps<"/broadcasts">) {
  return (
    <Page
      title="Broadcasts"
      intro="The official broadcasts of each region, and the extra feeds of single events. Open one to edit it or set up its relay."
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/broadcasts">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const { events } = await resolveEvents();
  const entries = feedEntries(doc);
  const extra = entries.filter((e) => e.owner.kind === "event");
  const numbers = (key: string) => carriedBy(doc, key).map((c) => c.number);

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section
        title="Regions"
        intro="Matched top to bottom against event titles; rank decides which block wins when two overlap (lower first). Sub-regions (e.g. Brazil) only air on their own broadcasts."
      >
        <div className="flex flex-col gap-5">
          {doc.regions.map((r, i) => {
            const own = entries.filter((e) => e.owner.kind === "region" && e.owner.region.key === r.key && !e.owner.subregion);
            const waiting = events.filter((e) => e.region === r.key && e.waitingForBroadcast);
            return (
              <div key={r.key}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/broadcasts/regions/${r.key}`} className="font-medium hover:underline">
                      {r.name}
                    </Link>
                    <Badge>rank {r.rank}</Badge>
                    {waiting.length > 0 && (
                      <Badge tone="warn">
                        {waiting.length} event{waiting.length > 1 ? "s" : ""} waiting for a broadcast
                      </Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Link href={`/broadcasts/regions/${r.key}`} className="whitespace-nowrap text-sm text-zinc-500 hover:underline">
                      Edit region
                    </Link>
                    <MoveButtons
                      action={moveRegion}
                      hidden={{ original: r.key }}
                      first={i === 0}
                      last={i === doc.regions.length - 1}
                      label={r.name}
                    />
                  </div>
                </div>
                <List
                  empty={
                    <>
                      No broadcast.{" "}
                      <Link href={`/broadcasts/regions/${r.key}#add`} className="underline">
                        Add one
                      </Link>
                    </>
                  }
                >
                  {own.map((e) => (
                    <FeedRow key={e.feed.liveKey} entry={e} channels={numbers(e.feed.liveKey)} />
                  ))}
                </List>
                {r.subregions.length > 0 && (
                  <div className="mt-2 flex flex-col gap-2 border-l-2 border-zinc-200 pl-4 dark:border-zinc-800">
                    {r.subregions.map((s) => {
                      const subFeeds = entries.filter(
                        (e) => e.owner.kind === "region" && e.owner.region.key === r.key && e.owner.subregion?.key === s.key,
                      );
                      return (
                        <div key={s.key}>
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="text-zinc-600 dark:text-zinc-400">{s.name}</span>
                            {s.useRegionBroadcasts && <Badge tone="ok">also on {r.name} broadcasts</Badge>}
                            {!s.useRegionBroadcasts && subFeeds.length === 0 && <Badge tone="warn">never live</Badge>}
                          </div>
                          {subFeeds.length > 0 && (
                            <div className="mt-1">
                              <List>
                                {subFeeds.map((e) => (
                                  <FeedRow key={e.feed.liveKey} entry={e} channels={numbers(e.feed.liveKey)} />
                                ))}
                              </List>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Section>

      <Section title="Extra feeds of single events" intro="Added on an event's page, e.g. a partner co-broadcast official for that event only.">
        <List empty="None.">
          {extra.map((e) => (
            <FeedRow key={e.feed.liveKey} entry={e} channels={numbers(e.feed.liveKey)} />
          ))}
        </List>
      </Section>

      <List>
        <Disclosure title="Add a region">
          <RegionForm action={saveRegion} />
        </Disclosure>
      </List>
    </>
  );
}
