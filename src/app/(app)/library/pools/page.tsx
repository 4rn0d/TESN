import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteSharedPool, saveSharedPool } from "@/config/actions";
import { isShared, knownLibraries, poolChannels, showsUsing } from "@/config/pools";
import { TEAMS_PLACEHOLDER, type ConfigDoc, type PoolConfig } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { FILLER } from "@/runtime/plan-service";
import { Badge, Code, Disclosure, Flash, Hidden, List, Loading, Notice, Page, Section, Submit } from "@/app/ui";
import { LIBRARY_TABS } from "@/app/(app)/sections";
import { PoolForm } from "@/app/(app)/pool-form";
import { loadPoolStatus, PoolStatusBadge, type ChannelPoolStatus } from "@/app/(app)/pool-status";

export default function PoolsPage(props: PageProps<"/library/pools">) {
  return (
    <Page
      title="Library"
      tabs={LIBRARY_TABS}
      intro={
        <>
          A pool is an ErsatzTV search or collection that channels draw programmes from. Define a pool once here and any
          channel can use it: picking it in a channel&apos;s day grid, an anchored show or a show adds it to that channel.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body {...props} />
      </Suspense>
    </Page>
  );
}

const ORDER_LABEL: Record<PoolConfig["order"], string> = { shuffle: "shuffle", chronological: "oldest first" };

async function Body({ searchParams }: Pick<PageProps<"/library/pools">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const status = loadPoolStatus();
  const libraries = knownLibraries(doc);
  const own = doc.channels.flatMap((c) => c.pools.filter((p): p is PoolConfig => !isShared(p)).map((p) => ({ channel: c, pool: p })));

  return (
    <>
      <Flash saved={saved} error={error} />
      <Section
        title="Shared pools"
        intro="Badges after a channel number come from that channel's last ErsatzTV build: whether the pool had anything to play."
      >
        <List empty="No shared pools yet: add one below.">
          {[...doc.pools]
            .sort((a, b) => a.key.localeCompare(b.key))
            .map((p) => (
              <SharedPool key={p.key} doc={doc} pool={p} libraries={libraries} status={status} />
            ))}
          <Disclosure title="Add a shared pool">
            <PoolForm action={saveSharedPool} hidden={{ original: "" }} libraries={libraries} submitLabel="Add pool" />
          </Disclosure>
        </List>
      </Section>

      {own.length > 0 && (
        <Section
          title="Channel-only pools"
          intro="Pools defined on one channel, or a channel's own version of a shared pool. Edit them on the channel; share one from there to use it elsewhere."
        >
          <List>
            {own.map(({ channel, pool }) => {
              const sharedToo = doc.pools.some((p) => p.key === pool.key);
              return (
                <div key={`${channel.number}-${pool.key}`} className="flex items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-medium">{pool.key}</span>
                      {sharedToo ? <Badge tone="info">own version of the shared pool</Badge> : <Badge>channel only</Badge>}
                      <PoolStatusBadge status={status.get(channel.number)?.get(pool.key)} />
                    </div>
                    <div className="mt-0.5 truncate font-mono text-xs text-zinc-500">{pool.query}</div>
                  </div>
                  <Link href={`/channels/${channel.number}/pools`} className="whitespace-nowrap text-sm text-zinc-500 hover:underline">
                    {channel.number} · {channel.name} ›
                  </Link>
                </div>
              );
            })}
          </List>
        </Section>
      )}
    </>
  );
}

function SharedPool({
  doc,
  pool,
  libraries,
  status,
}: {
  doc: ConfigDoc;
  pool: PoolConfig;
  libraries: string[];
  status: Map<string, Map<string, ChannelPoolStatus>>;
}) {
  const channels = poolChannels(doc, pool.key);
  const listing = channels.filter((c) => c.shared);
  const ownVersions = channels.filter((c) => !c.shared);
  const shows = showsUsing(doc, pool.key);
  const unused = listing.length === 0 && shows.length === 0;
  const fillerReplaced = pool.key === FILLER && !!doc.settings.fillerQuery;

  return (
    <Disclosure
      title={<span className="font-mono text-sm">{pool.key}</span>}
      meta={pool.note || <span className="font-mono text-xs">{pool.query}</span>}
      badges={
        <>
          <Badge>{ORDER_LABEL[pool.order]}</Badge>
          {pool.kind === "collection" && <Badge tone="info">collection</Badge>}
          {pool.query.includes(TEAMS_PLACEHOLDER) && <Badge tone="info">{"{teams}"}: shows only</Badge>}
          {fillerReplaced && <Badge tone="info">replaced by Settings</Badge>}
          {unused && !fillerReplaced && <Badge tone="warn">unused</Badge>}
          {listing.map(({ channel }) => (
            <PoolStatusBadge key={channel.number} channel={channel.number} status={status.get(channel.number)?.get(pool.key)} />
          ))}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {fillerReplaced && (
          <Notice tone="ok">
            Settings → Filler is set, so channels close their gaps with <Code>{doc.settings.fillerQuery}</Code> instead.
          </Notice>
        )}
        <Usage
          channels={listing.map(({ channel, usage }) => ({ number: channel.number, name: channel.name, usage }))}
          shows={shows.map((s) => s.title)}
          ownVersions={ownVersions.map(({ channel }) => channel.number)}
        />
        <PoolForm
          action={saveSharedPool}
          pool={pool}
          hidden={{ original: pool.key }}
          libraries={libraries}
          submitLabel="Save pool"
        />
        <form action={deleteSharedPool}>
          <Hidden name="original" value={pool.key} />
          <Submit tone="danger">Delete pool</Submit>
        </form>
      </div>
    </Disclosure>
  );
}

function Usage({
  channels,
  shows,
  ownVersions,
}: {
  channels: { number: string; name: string; usage: string[] }[];
  shows: string[];
  ownVersions: string[];
}) {
  if (!channels.length && !shows.length && !ownVersions.length)
    return <p className="text-sm text-zinc-500">No channel or show uses it yet.</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {channels.map((c) => (
        <li key={c.number}>
          <Link href={`/channels/${c.number}`} className="font-medium hover:underline">
            {c.number} · {c.name}
          </Link>
          <span className="text-zinc-500">: {c.usage.length ? c.usage.join(", ") : "listed, nothing airs it"}</span>
        </li>
      ))}
      {shows.length > 0 && (
        <li>
          <Link href="/library/shows" className="font-medium hover:underline">
            Shows
          </Link>
          <span className="text-zinc-500">: {shows.join(", ")}</span>
        </li>
      )}
      {ownVersions.length > 0 && (
        <li className="text-zinc-500">Channel {ownVersions.join(", ")} uses its own version instead.</li>
      )}
    </ul>
  );
}
