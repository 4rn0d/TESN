import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import {
  deleteRegion,
  deleteSubregion,
  moveBroadcast,
  moveSubregion,
  saveBroadcast,
  saveRegion,
  saveSubregion,
} from "@/config/actions";
import type { ConfigDoc, RegionConfig, SubregionConfig } from "@/config/schema";
import { loadConfig } from "@/config/store";
import type { ResolvedEvent } from "@/events/classify";
import { resolveEvents } from "@/events/resolve";
import {
  Badge,
  Check,
  Code,
  DangerZone,
  Disclosure,
  Field,
  Flash,
  Grid,
  Hidden,
  List,
  ListRow,
  Loading,
  Notice,
  Page,
  Section,
  Submit,
} from "@/app/ui";
import { FeedForm, MoveButtons } from "@/app/(app)/feed-form";
import { FeedRow } from "@/app/(app)/feed-row";
import { carriedBy, feedEntries } from "@/app/(app)/feeds";
import { RegionForm } from "@/app/(app)/broadcasts/region-form";

export default function RegionPage(props: PageProps<"/broadcasts/regions/[key]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: PageProps<"/broadcasts/regions/[key]">) {
  await requireUser();
  const [{ key }, { saved, error }] = await Promise.all([params, searchParams]);
  const doc = loadConfig();
  const r = doc.regions.find((x) => x.key === decodeURIComponent(key));
  if (!r) notFound();
  const { events } = await resolveEvents();
  const inRegion = events.filter((e) => e.region === r.key && e.included);
  const waiting = inRegion.filter((e) => e.waitingForBroadcast);
  const regionWide = inRegion.filter((e) => !e.subregion);

  return (
    <Page title={r.name} back={{ href: "/broadcasts", label: "Broadcasts" }} badges={<Badge>rank {r.rank}</Badge>}>
      <Flash saved={saved} error={error} />
      {waiting.length > 0 && (
        <Notice tone="warn">
          {waiting.length} event(s) would go live but have no broadcast to air on:{" "}
          {waiting.map((e) => e.title).join(", ")}.
        </Notice>
      )}

      <Section
        title={`${r.name} broadcasts`}
        intro={
          r.subregions.length > 0
            ? `For ${r.name} events that match no sub-region (e.g. the league itself), and for sub-regions that use them.`
            : "A match airs on the first broadcast that lists one of its streams."
        }
      >
        <Broadcasts doc={doc} region={r} subregion={null} />
      </Section>

      <Section
        title="Sub-regions"
        intro={
          <>
            Parts of {r.name} with their own broadcasts, matched top to bottom on the event title. An event of a
            sub-region only airs on that sub-region&apos;s broadcasts, plus {r.name}&apos;s if it uses them. A
            sub-region with neither never goes live.
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {r.subregions.map((s, i) => (
            <SubregionBlock
              key={s.key}
              doc={doc}
              region={r}
              sub={s}
              events={inRegion.filter((e) => e.subregion === s.key)}
              first={i === 0}
              last={i === r.subregions.length - 1}
            />
          ))}
          <List>
            <Disclosure title="Add a sub-region">
              <SubregionForm region={r} />
            </Disclosure>
          </List>
        </div>
      </Section>

      <Section title="Current events" intro={`${inRegion.length} VCT event(s) in ${r.name} right now, ${regionWide.length} region-wide.`}>
        <List empty="None.">
          {inRegion.map((e) => (
            <ListRow
              key={e.vlrEventId}
              href={`/events/${e.vlrEventId}`}
              title={e.title}
              meta={[e.tier ? `T${e.tier}` : null, e.dates].filter(Boolean).join(" · ")}
              badges={
                <>
                  {e.subregionName && <Badge tone="info">{e.subregionName}</Badge>}
                  <Badge tone={e.live ? "ok" : e.waitingForBroadcast ? "warn" : "muted"}>
                    {e.live ? "live" : e.reason}
                  </Badge>
                </>
              }
            />
          ))}
        </List>
      </Section>

      <Section title="Region settings">
        <RegionForm action={saveRegion} region={r} />
      </Section>

      <DangerZone>
        <form action={deleteRegion}>
          <Hidden name="original" value={r.key} />
          <Submit tone="danger">Delete {r.name} and its broadcasts</Submit>
        </form>
      </DangerZone>
    </Page>
  );
}

/** A region's or sub-region's broadcast list, reorderable, with its add form. */
function Broadcasts({ doc, region, subregion }: { doc: ConfigDoc; region: RegionConfig; subregion: SubregionConfig | null }) {
  const own = feedEntries(doc).filter(
    (e) => e.owner.kind === "region" && e.owner.region.key === region.key && (e.owner.subregion?.key ?? null) === (subregion?.key ?? null),
  );
  const owner = { region: region.key, subregion: subregion?.key ?? "" };
  const scope = subregion?.name ?? region.name;
  return (
    <div className="flex flex-col gap-3">
      {own.length > 0 && (
        <List>
          {own.map((e, j) => (
            <FeedRow
              key={e.feed.liveKey}
              entry={e}
              channels={carriedBy(doc, e.feed.liveKey).map((c) => c.number)}
              aside={
                <MoveButtons
                  action={moveBroadcast}
                  hidden={{ ...owner, original: e.feed.liveKey }}
                  first={j === 0}
                  last={j === own.length - 1}
                  label={e.title}
                />
              }
            />
          ))}
        </List>
      )}
      <List>
        <Disclosure title={`Add a broadcast to ${scope}`}>
          <FeedForm action={saveBroadcast} hidden={owner} />
        </Disclosure>
      </List>
    </div>
  );
}

function SubregionBlock({
  doc,
  region,
  sub,
  events,
  first,
  last,
}: {
  doc: ConfigDoc;
  region: RegionConfig;
  sub: SubregionConfig;
  events: ResolvedEvent[];
  first: boolean;
  last: boolean;
}) {
  const offAir = !sub.useRegionBroadcasts && sub.broadcasts.length === 0;
  return (
    <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{sub.name}</span>
            {offAir ? (
              <Badge tone="warn">never live</Badge>
            ) : sub.useRegionBroadcasts ? (
              <Badge tone="ok">also on {region.name} broadcasts</Badge>
            ) : (
              <Badge tone="ok">own broadcasts only</Badge>
            )}
            <Badge>{events.length} current event(s)</Badge>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            Title matches <Code>{sub.pattern}</Code>
          </p>
        </div>
        <MoveButtons action={moveSubregion} hidden={{ region: region.key, original: sub.key }} first={first} last={last} label={sub.name} />
      </div>
      <Broadcasts doc={doc} region={region} subregion={sub} />
      <div className="mt-3">
        <List>
          <Disclosure title={`Edit ${sub.name}`}>
            <SubregionForm region={region} sub={sub} />
            <form action={deleteSubregion} className="mt-3">
              <Hidden name="region" value={region.key} />
              <Hidden name="original" value={sub.key} />
              <Submit tone="danger">Delete sub-region</Submit>
            </form>
          </Disclosure>
        </List>
      </div>
    </div>
  );
}

function SubregionForm({ region, sub }: { region: RegionConfig; sub?: SubregionConfig }) {
  return (
    <form action={saveSubregion} className="flex flex-col gap-3">
      <Hidden name="region" value={region.key} />
      <Hidden name="original" value={sub?.key ?? ""} />
      <Grid cols={3}>
        <Field label="Name" name="name" defaultValue={sub?.name} placeholder="Brazil" />
        <Field label="Key" name="key" defaultValue={sub?.key} mono placeholder="brazil" />
        <Field label="Title pattern" name="pattern" defaultValue={sub?.pattern} mono placeholder="\bBrazil\b" hint="Regex, case-insensitive" />
      </Grid>
      <Check
        name="useRegionBroadcasts"
        label={`Also air on the ${region.name} broadcasts (e.g. North America on the Americas broadcast)`}
        defaultChecked={sub?.useRegionBroadcasts ?? false}
      />
      <div>
        <Submit tone={sub ? "quiet" : "primary"}>{sub ? "Save sub-region" : "Add sub-region"}</Submit>
      </div>
    </form>
  );
}
