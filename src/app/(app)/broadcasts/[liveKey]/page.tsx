import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteBroadcast, deleteExtraFeed, saveBroadcast, saveExtraFeed } from "@/config/actions";
import { allFeeds } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { Badge, Code, DangerZone, Flash, Hidden, List, ListRow, Loading, Page, Section, Submit } from "@/app/ui";
import { FeedForm } from "@/app/(app)/feed-form";
import { carriedBy, feedEntries, relayState } from "@/app/(app)/feeds";
import { RelayHelp } from "@/app/(app)/relay-help";

export default function BroadcastPage(props: PageProps<"/broadcasts/[liveKey]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: PageProps<"/broadcasts/[liveKey]">) {
  await requireUser();
  const [{ liveKey }, { saved, error }] = await Promise.all([params, searchParams]);
  const doc = loadConfig();
  const entry = feedEntries(doc).find((e) => e.feed.liveKey === liveKey);
  if (!entry) notFound();
  const { feed, owner } = entry;
  const { events } = await resolveEvents();
  const airing = events.filter((e) => e.live && e.feeds.some((f) => f.liveKey === liveKey));
  const channels = carriedBy(doc, liveKey);
  const relay = relayState(feed);
  const ownerField: Record<string, string | number> =
    owner.kind === "event"
      ? { event: owner.override.vlrEventId }
      : { region: owner.region.key, subregion: owner.subregion?.key ?? "" };

  return (
    <Page
      title={entry.title}
      back={{ href: entry.ownerHref, label: entry.ownerLabel }}
      badges={
        <>
          <Badge tone={relay.tone}>{relay.label}</Badge>
          {owner.kind === "event" && <Badge tone="info">extra feed</Badge>}
          {owner.kind === "region" && owner.subregion && <Badge>{owner.subregion.name} only</Badge>}
        </>
      }
      intro={
        <>
          Live key <Code>{feed.liveKey}</Code>
          {owner.kind === "event" && (
            <>
              {" "}
              · only for{" "}
              <Link href={entry.ownerHref} className="underline">
                {entry.ownerLabel}
              </Link>
            </>
          )}
        </>
      }
    >
      <Flash saved={saved} error={error} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title="On channels">
          <List
            empty={
              <>
                Not carried yet.{" "}
                {feed.relaySearch ? "Tick it on a channel's page." : "Set up the relay first, then tick it on a channel."}
              </>
            }
          >
            {channels.map((c) => (
              <ListRow key={c.number} href={`/channels/${c.number}`} title={`${c.number} · ${c.name}`} />
            ))}
          </List>
          {feed.relaySearch && (
            <p className="mt-3 text-sm">
              <Link href="/channels" className="text-zinc-500 underline">
                Add it to a channel
              </Link>
            </p>
          )}
        </Section>
        <Section title="Going live on it">
          <List empty="No live event right now.">
            {airing.slice(0, 5).map((e) => (
              <ListRow key={e.vlrEventId} href={`/events/${e.vlrEventId}`} title={e.title} meta={e.dates ?? undefined} />
            ))}
          </List>
          {airing.length > 5 && (
            <p className="mt-3 text-sm text-zinc-500">
              and {airing.length - 5} more on{" "}
              <Link href="/events" className="underline">
                Events
              </Link>
            </p>
          )}
        </Section>
      </div>

      <Section title="Relay" intro="The Dispatcharr channel and ErsatzTV remote stream this feed airs through.">
        <RelayHelp
          feed={feed}
          settings={doc.settings}
          allFeeds={allFeeds(doc)}
          suggestedTitle={entry.suggestedTitle}
          back={`/broadcasts/${feed.liveKey}`}
        />
      </Section>

      <Section title="Feed">
        <FeedForm
          action={owner.kind === "region" ? saveBroadcast : saveExtraFeed}
          hidden={ownerField}
          feed={feed}
          noun={owner.kind === "region" ? "broadcast" : "feed"}
        />
      </Section>

      <DangerZone>
        <form action={owner.kind === "region" ? deleteBroadcast : deleteExtraFeed}>
          {Object.entries(ownerField).map(([k, v]) => (
            <Hidden key={k} name={k} value={v} />
          ))}
          <Hidden name="original" value={feed.liveKey} />
          <Submit tone="danger">Delete this {owner.kind === "region" ? "broadcast" : "feed"}</Submit>
        </form>
        <span className="text-sm text-zinc-500">
          Also removes it from {channels.length ? channels.map((c) => c.number).join(", ") : "no channel"}. The remote-stream
          file is left in place.
        </span>
      </DangerZone>
    </Page>
  );
}
