import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import {
  deleteAnchoredShow,
  deleteChannel,
  deleteDaypart,
  deletePool,
  saveAnchoredShow,
  saveDaypart,
  savePool,
  updateChannel,
} from "@/config/actions";
import { POOL_KINDS, POOL_ORDERS, type AnchoredShowConfig, type DaypartConfig, type PoolConfig } from "@/config/schema";
import { ROLE_OPTIONS } from "@/config/labels";
import { loadConfig } from "@/config/store";
import { Check, Field, Flash, Grid, Hidden, Loading, Page, Section, Select, Submit } from "../../../ui";

export default function ChannelPage(props: PageProps<"/channels/[number]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Body {...props} />
    </Suspense>
  );
}

const hourLabel = (h: number) => `${String(h % 24).padStart(2, "0")}:00${h >= 24 ? " (+1 day)" : ""}`;

async function Body({ params, searchParams }: PageProps<"/channels/[number]">) {
  await requireUser();
  const [{ number }, { saved, error }] = await Promise.all([params, searchParams]);
  const doc = loadConfig();
  const ch = doc.channels.find((c) => c.number === number);
  if (!ch) notFound();
  const feeds = [
    ...doc.regions.flatMap((r) => r.broadcasts.map((f) => ({ ...f, title: `${r.name} broadcast${f.suffix}` }))),
    ...doc.eventOverrides.flatMap((o) =>
      o.extraFeeds.map((f) => ({ ...f, title: `extra feed of event ${o.vlrEventId}${o.title ? ` (${o.title})` : ""}` })),
    ),
  ];
  const poolKeys = ch.pools.map((p) => p.key);

  return (
    <Page
      title={`${ch.number} · ${ch.name}`}
      intro={
        <Link href="/channels" className="hover:underline">
          ← Channels
        </Link>
      }
    >
      <Flash saved={saved} error={error} />

      <Section title="Channel">
        <form action={updateChannel} className="flex flex-col gap-4">
          <Hidden name="original" value={ch.number} />
          <Grid cols={3}>
            <Field label="Number" name="number" defaultValue={ch.number} />
            <Field label="Name" name="name" defaultValue={ch.name} />
            <Select label="Role" name="role" options={ROLE_OPTIONS} defaultValue={ch.role} />
          </Grid>
          <fieldset>
            <legend className="mb-2 text-sm text-zinc-600 dark:text-zinc-400">Live broadcasts this channel may air</legend>
            {feeds.length === 0 && (
              <p className="text-sm text-zinc-500">
                No feeds yet: add broadcasts under <Link href="/regions" className="underline">Regions</Link>.
              </p>
            )}
            <div className="flex flex-col gap-1.5">
              {feeds.map((f) => (
                <Check
                  key={f.liveKey}
                  name="liveKeys"
                  value={f.liveKey}
                  defaultChecked={ch.liveKeys.includes(f.liveKey)}
                  disabled={!f.relaySearch && !ch.liveKeys.includes(f.liveKey)}
                  label={
                    <>
                      {f.title}{" "}
                      <span className="text-zinc-500">
                        {f.relaySearch ? (
                          <span className="font-mono text-xs">{f.liveKey}</span>
                        ) : (
                          "no relay search yet: set it under Regions"
                        )}
                      </span>
                    </>
                  }
                />
              ))}
            </div>
          </fieldset>
          <div>
            <Submit>Save channel</Submit>
          </div>
        </form>
        <form action={deleteChannel} className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
          <Hidden name="original" value={ch.number} />
          <Submit tone="danger">Delete channel {ch.number}</Submit>
        </form>
      </Section>

      <Section
        title="Content pools"
        intro={
          <>
            What this channel plays outside live blocks: ErsatzTV searches, by name, used by the day grid and anchored
            shows. Live relays are not pools: each broadcast carries its own relay search.
          </>
        }
      >
        <div className="flex flex-col gap-3">
          {ch.pools.map((p) => (
            <div key={p.key} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
              <PoolForm channel={ch.number} pool={p} />
              <form action={deletePool} className="mt-1">
                <Hidden name="channel" value={ch.number} />
                <Hidden name="original" value={p.key} />
                <Submit tone="danger">Delete {p.key}</Submit>
              </form>
            </div>
          ))}
          <div className="rounded-lg border border-dashed border-zinc-300 p-3 dark:border-zinc-700">
            <p className="mb-2 text-sm font-medium">Add a pool</p>
            <PoolForm channel={ch.number} />
          </div>
        </div>
      </Section>

      <Section
        title="Day grid"
        intro="What plays outside live blocks, by local hour. Hours past 24 run into the next morning (23 → 30 = until 06:00). The fallback pool is used when the main one runs out."
      >
        <div className="flex flex-col gap-2">
          {ch.dayparts.map((d, i) => (
            <div key={`${i}-${d.start}`} className="flex flex-col gap-1">
              <DaypartForm channel={ch.number} pools={poolKeys} daypart={d} index={i} />
              <p className="px-1 text-xs text-zinc-500">
                {hourLabel(d.start)} → {hourLabel(d.end)}
              </p>
            </div>
          ))}
          <div className="mt-2 border-t border-dashed border-zinc-300 pt-3 dark:border-zinc-700">
            <p className="mb-2 text-sm font-medium">Add a daypart</p>
            <DaypartForm channel={ch.number} pools={poolKeys} />
          </div>
        </div>
      </Section>

      <Section
        title="Anchored shows"
        intro="One item of a pool at a fixed local time (e.g. Plat Chat at 19:00). If a live block covers it, it can slide to right after the block's recap."
      >
        <div className="flex flex-col gap-2">
          {ch.anchoredShows.map((a, i) => (
            <AnchoredForm key={i} channel={ch.number} pools={poolKeys} show={a} index={i} />
          ))}
          <div className="mt-2 border-t border-dashed border-zinc-300 pt-3 dark:border-zinc-700">
            <p className="mb-2 text-sm font-medium">Add an anchored show</p>
            <AnchoredForm channel={ch.number} pools={poolKeys} />
          </div>
        </div>
      </Section>
    </Page>
  );
}

function PoolForm({ channel, pool }: { channel: string; pool?: PoolConfig }) {
  return (
    <form action={savePool} className="flex flex-col gap-2">
      <Hidden name="channel" value={channel} />
      <Hidden name="original" value={pool?.key ?? ""} />
      <Grid cols={4}>
        <Field label="Key" name="key" defaultValue={pool?.key} mono placeholder="SHOWS" />
        <Select label="Kind" name="kind" options={POOL_KINDS} defaultValue={pool?.kind ?? "search"} />
        <Select label="Order" name="order" options={POOL_ORDERS} defaultValue={pool?.order ?? "shuffle"} />
        <div className="flex items-end">
          <Submit tone={pool ? "quiet" : "primary"}>{pool ? "Save" : "Add pool"}</Submit>
        </div>
      </Grid>
      <Field
        label={pool?.kind === "collection" ? "Collection" : "Search query"}
        name="query"
        defaultValue={pool?.query}
        mono
        placeholder='library_name:"VCT Highlights" AND released_inthelast:"2 days"'
      />
    </form>
  );
}

function DaypartForm({
  channel,
  pools,
  daypart,
  index,
}: {
  channel: string;
  pools: string[];
  daypart?: DaypartConfig;
  index?: number;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <form action={saveDaypart} className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
        <Hidden name="channel" value={channel} />
        <Hidden name="index" value={index ?? ""} />
        <Field label="From hour" name="start" type="number" min={0} max={30} defaultValue={daypart?.start} placeholder="from" />
        <Field label="To hour" name="end" type="number" min={0} max={30} defaultValue={daypart?.end} placeholder="to" />
        <Field label="Label" name="label" defaultValue={daypart?.label} mono placeholder="MORNING" />
        <Select label="Pool" name="pool" options={pools} defaultValue={daypart?.pool} />
        <Select label="Fallback" name="fallback" options={pools} defaultValue={daypart?.fallback} />
        <div className="flex items-end">
          <Submit tone={daypart ? "quiet" : "primary"}>{daypart ? "Save" : "Add"}</Submit>
        </div>
      </form>
      {daypart && index !== undefined && (
        <form action={deleteDaypart}>
          <Hidden name="channel" value={channel} />
          <Hidden name="index" value={index} />
          <Submit tone="danger">Delete</Submit>
        </form>
      )}
    </div>
  );
}

function AnchoredForm({
  channel,
  pools,
  show,
  index,
}: {
  channel: string;
  pools: string[];
  show?: AnchoredShowConfig;
  index?: number;
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      <form action={saveAnchoredShow} className="flex flex-1 flex-wrap items-end gap-3">
        <Hidden name="channel" value={channel} />
        <Hidden name="index" value={index ?? ""} />
        <Select label="Pool" name="pool" options={pools} defaultValue={show?.pool} />
        <Field label="Local time" name="time" type="time" defaultValue={show?.time} />
        <div className="pb-2">
          <Check name="slidesAfterLive" label="Slides after a live block" defaultChecked={show?.slidesAfterLive ?? true} />
        </div>
        <Submit tone={show ? "quiet" : "primary"}>{show ? "Save" : "Add"}</Submit>
      </form>
      {show && index !== undefined && (
        <form action={deleteAnchoredShow}>
          <Hidden name="channel" value={channel} />
          <Hidden name="index" value={index} />
          <Submit tone="danger">Delete</Submit>
        </form>
      )}
    </div>
  );
}
