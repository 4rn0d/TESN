import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { requireUser } from "@/auth/dal";
import {
  addSharedPoolToChannel,
  customisePool,
  deleteAnchoredShow,
  deleteChannel,
  deleteDaypart,
  deletePool,
  saveAnchoredShow,
  saveDaypart,
  savePool,
  sharePool,
  updateChannel,
  useSharedPool,
} from "@/config/actions";
import { channelUsage, isShared, knownLibraries, poolKeyOf, type ChannelPool } from "@/config/pools";
import { ROLE_OPTIONS } from "@/config/labels";
import {
  TEAMS_PLACEHOLDER,
  WEEKDAYS,
  type AnchoredShowConfig,
  type ChannelConfig,
  type ConfigDoc,
  type DaypartConfig,
  type PoolConfig,
} from "@/config/schema";
import { loadConfig } from "@/config/store";
import { FILLER } from "@/runtime/plan-service";
import {
  Badge,
  Check,
  Code,
  DangerZone,
  Disclosure,
  Facts,
  Field,
  Flash,
  Grid,
  Hidden,
  List,
  Loading,
  Notice,
  Page,
  Section,
  Select,
  Submit,
} from "@/app/ui";
import { feedEntries, relayState } from "@/app/(app)/feeds";
import { PoolForm } from "@/app/(app)/pool-form";
import { loadPoolStatus, PoolStatusBadge, type ChannelPoolStatus } from "@/app/(app)/pool-status";
import { channelTabs } from "@/app/(app)/sections";

const hh = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
const span = (d: DaypartConfig) => `${hh(d.start)} → ${hh(d.end)}${d.end > 24 ? " (+1)" : ""}`;
const roleLabel = (role: string) => (role === "vct" ? "VCT channel" : "Main Event");

/** Everything a channel's tabs read, loaded once per request. 404 for an unknown channel. */
export function loadChannel(number: string) {
  const doc = loadConfig();
  const ch = doc.channels.find((c) => c.number === number);
  if (!ch) notFound();
  const feeds = feedEntries(doc);
  const poolKeys = ch.pools.map(poolKeyOf);
  /** Shared pools this channel doesn't list yet: picking one adds it. */
  const otherShared = doc.pools.map((p) => p.key).filter((k) => !poolKeys.includes(k));
  const pickable = [...poolKeys, ...otherShared.map((k) => ({ value: k, label: `${k} (shared, adds it)` }))];
  /** What a daypart or an anchored show can air: a pool, or a show (Shows page). */
  const airable = [...pickable, ...doc.shows.map((s) => ({ value: s.key, label: `${s.title} (show)` }))];
  const status = loadPoolStatus().get(ch.number);
  return { doc, ch, feeds, poolKeys, otherShared, pickable, airable, status };
}

export type ChannelCtx = ReturnType<typeof loadChannel>;

/** Read a channel tab's params and search params (each tab page is the same shape). */
export async function channelRequest(props: {
  params: Promise<{ number: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireUser();
  const [{ number }, { saved, error }] = await Promise.all([props.params, props.searchParams]);
  return { ctx: loadChannel(number), saved, error };
}

/** The channel's title, its tabs (with what needs doing on each) and the save message. */
export function ChannelShell({
  ctx,
  saved,
  error,
  children,
}: {
  ctx: ChannelCtx;
  saved?: string | string[];
  error?: string | string[];
  children: ReactNode;
}) {
  const { ch } = ctx;
  return (
    <Page
      title={`${ch.number} · ${ch.name}`}
      back={{ href: "/channels", label: "Channels" }}
      badges={<Badge>{roleLabel(ch.role)}</Badge>}
      tabs={channelTabs(ch.number, {
        live: { n: ch.liveKeys.length, warn: ch.liveKeys.length === 0 },
        schedule: { n: ch.dayparts.length + ch.anchoredShows.length, warn: ch.dayparts.length === 0 },
        pools: { n: ch.pools.length },
      })}
    >
      <Flash saved={saved} error={error} />
      {children}
    </Page>
  );
}

/** Loading state shared by the tabs. */
export const ChannelLoading = () => <Loading />;

export function LiveSection({ ctx }: { ctx: ChannelCtx }) {
  const { ch, feeds } = ctx;
  return (
    <Section title="Live broadcasts" intro="Which feeds this channel airs when their event goes live.">
      <form action={updateChannel} className="flex flex-col gap-3">
        <ChannelHidden ch={ch} keep="settings" />
        {feeds.length === 0 ? (
          <p className="text-sm text-zinc-500">
            No broadcasts yet: add them under <Link href="/broadcasts" className="underline">Broadcasts</Link>.
          </p>
        ) : (
          <List>
            {feeds.map(({ feed, title }) => {
              const on = ch.liveKeys.includes(feed.liveKey);
              const relay = relayState(feed);
              return (
                <div key={feed.liveKey} className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <Check
                    name="liveKeys"
                    value={feed.liveKey}
                    defaultChecked={on}
                    disabled={!feed.relaySearch && !on}
                    label={title}
                  />
                  <span className="flex items-center gap-2">
                    {!feed.relaySearch && <Badge tone={relay.tone}>{relay.label}</Badge>}
                    <Link href={`/broadcasts/${feed.liveKey}`} className="text-sm text-zinc-500 hover:underline">
                      Open
                    </Link>
                  </span>
                </div>
              );
            })}
          </List>
        )}
        <div>
          <Submit>Save live broadcasts</Submit>
        </div>
      </form>
    </Section>
  );
}

export function ScheduleSections({ ctx }: { ctx: ChannelCtx }) {
  const { ch, poolKeys, pickable, airable } = ctx;
  return (
    <>
      <Section
        title="Day grid"
        intro="What plays outside live blocks, by local hour. Hours past 24 run into the next morning (23 → 30 = until 06:00)."
      >
        <div className="flex flex-col gap-3">
          <Timeline dayparts={ch.dayparts} pools={poolKeys} />
          <List empty="No dayparts yet.">
            {ch.dayparts.map((d, i) => (
              <Disclosure
                key={`${i}-${d.start}`}
                title={
                  <>
                    <span className="font-mono text-sm tabular-nums">{span(d)}</span> · {d.label}
                  </>
                }
                meta={`${d.pool}, falls back to ${d.fallback}`}
              >
                <DaypartForm channel={ch.number} pools={pickable} airable={airable} daypart={d} index={i} />
                <DeleteRow action={deleteDaypart} channel={ch.number} index={i} label="Delete daypart" />
              </Disclosure>
            ))}
            <Disclosure title="Add a daypart">
              <DaypartForm channel={ch.number} pools={pickable} airable={airable} />
            </Disclosure>
          </List>
        </div>
      </Section>

      <Section
        title="Anchored shows"
        intro="One item of a pool, or a show (for its length), at a fixed local time, every day or on chosen days (weekly). If a live block covers it, it can slide to right after the recap."
      >
        <List>
          {ch.anchoredShows.map((a, i) => (
            <Disclosure
              key={i}
              title={
                <>
                  <span className="font-mono text-sm tabular-nums">{a.time}</span> · {a.pool} · {showDays(a)}
                </>
              }
              badges={a.slidesAfterLive ? <Badge>slides after live</Badge> : <Badge tone="warn">skipped if live</Badge>}
            >
              <AnchoredForm channel={ch.number} pools={airable} show={a} index={i} />
              <DeleteRow action={deleteAnchoredShow} channel={ch.number} index={i} label="Delete show" />
            </Disclosure>
          ))}
          <Disclosure title="Add an anchored show">
            <AnchoredForm channel={ch.number} pools={airable} />
          </Disclosure>
        </List>
      </Section>
    </>
  );
}

export function PoolsSection({ ctx }: { ctx: ChannelCtx }) {
  const { doc, ch, otherShared, status } = ctx;
  return (
    <Section
      id="pools"
      title="Content pools"
      intro={
        <>
          What this channel declares to ErsatzTV, in this order (it seeds each shuffle with the position, so new pools go
          last). Shared pools are edited on the <Link href="/library/pools" className="underline">Pools</Link> page; a
          channel-only pool, or this channel&apos;s own version of a shared one, is edited here.
        </>
      }
    >
      <List>
        {ch.pools.map((entry) => (
          <ChannelPoolRow key={poolKeyOf(entry)} doc={doc} ch={ch} entry={entry} status={status?.get(poolKeyOf(entry))} />
        ))}
        {otherShared.length > 0 && (
          <form action={addSharedPoolToChannel} className="flex flex-wrap items-end gap-3 px-4 py-3">
            <Hidden name="channel" value={ch.number} />
            <div className="min-w-48">
              <Select label="Add a shared pool" name="key" options={otherShared} />
            </div>
            <Submit tone="quiet">Add</Submit>
          </form>
        )}
        <Disclosure title="Add a channel-only pool">
          <PoolForm
            action={savePool}
            hidden={{ channel: ch.number, original: "" }}
            libraries={knownLibraries(doc)}
            submitLabel="Add pool"
          />
        </Disclosure>
      </List>
    </Section>
  );
}

export function SettingsSections({ ctx }: { ctx: ChannelCtx }) {
  const { ch } = ctx;
  return (
    <>
      <Section title="Channel settings">
        <form action={updateChannel} className="flex flex-col gap-3">
          <ChannelHidden ch={ch} keep="liveKeys" />
          <Hidden name="tab" value="settings" />
          <Grid cols={3}>
            <Field label="Number" name="number" defaultValue={ch.number} hint="The ErsatzTV channel number" />
            <Field label="Name" name="name" defaultValue={ch.name} />
            <Select label="Role" name="role" options={ROLE_OPTIONS} defaultValue={ch.role} />
          </Grid>
          <div>
            <Submit tone="quiet">Save settings</Submit>
          </div>
        </form>
      </Section>

      <DangerZone>
        <form action={deleteChannel}>
          <Hidden name="original" value={ch.number} />
          <Submit tone="danger">Delete channel {ch.number}</Submit>
        </form>
        <span className="text-sm text-zinc-500">Only removes it from TESN Control, not from ErsatzTV.</span>
      </DangerZone>
    </>
  );
}

/**
 * updateChannel saves number, name, role and live broadcasts together; each of
 * the two forms sends the half it doesn't edit as it is.
 */
function ChannelHidden({ ch, keep }: { ch: ChannelConfig; keep: "settings" | "liveKeys" }) {
  return (
    <>
      <Hidden name="original" value={ch.number} />
      {keep === "settings" ? (
        <>
          <Hidden name="number" value={ch.number} />
          <Hidden name="name" value={ch.name} />
          <Hidden name="role" value={ch.role} />
        </>
      ) : (
        ch.liveKeys.map((k) => <Hidden key={k} name="liveKeys" value={k} />)
      )}
    </>
  );
}

const SHADES = [
  "bg-sky-200 dark:bg-sky-900",
  "bg-violet-200 dark:bg-violet-900",
  "bg-emerald-200 dark:bg-emerald-900",
  "bg-amber-200 dark:bg-amber-900",
  "bg-rose-200 dark:bg-rose-900",
  "bg-teal-200 dark:bg-teal-900",
  "bg-zinc-300 dark:bg-zinc-700",
];

/** The day grid as one strip, one colour per pool. */
function Timeline({ dayparts, pools }: { dayparts: DaypartConfig[]; pools: string[] }) {
  if (dayparts.length === 0) return null;
  const from = Math.min(...dayparts.map((d) => d.start));
  const to = Math.max(from + 24, ...dayparts.map((d) => d.end));
  const pct = (h: number) => `${((h - from) / (to - from)) * 100}%`;
  const shade = (pool: string) => SHADES[Math.max(0, pools.indexOf(pool)) % SHADES.length];
  const ticks = Array.from({ length: Math.floor((to - from) / 3) + 1 }, (_, i) => from + i * 3);
  return (
    <div>
      <div className="relative h-10 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-900">
        {dayparts.map((d, i) => (
          <div
            key={i}
            title={`${span(d)} · ${d.label} · ${d.pool}`}
            className={`absolute inset-y-0 flex items-center overflow-hidden border-r border-white px-2 text-xs font-medium dark:border-zinc-950 ${shade(d.pool)}`}
            style={{ left: pct(d.start), width: pct(from + d.end - d.start) }}
          >
            <span className="truncate">{d.label}</span>
          </div>
        ))}
      </div>
      <div className="relative mt-1 h-4 text-[10px] text-zinc-500 tabular-nums">
        {ticks.map((h) => (
          <span key={h} className="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full" style={{ left: pct(h) }}>
            {hh(h)}
          </span>
        ))}
      </div>
    </div>
  );
}

function DeleteRow({
  action,
  channel,
  index,
  label,
}: {
  action: (f: FormData) => Promise<void>;
  channel: string;
  index: number;
  label: string;
}) {
  return (
    <form action={action} className="mt-3">
      <Hidden name="channel" value={channel} />
      <Hidden name="index" value={index} />
      <Submit tone="danger">{label}</Submit>
    </form>
  );
}

const ORDER_LABEL: Record<PoolConfig["order"], string> = { shuffle: "shuffle", chronological: "oldest first" };

/** One pool in the channel's list: shared (read here, edited on Pools) or the channel's own. */
function ChannelPoolRow({
  doc,
  ch,
  entry,
  status,
}: {
  doc: ConfigDoc;
  ch: ChannelConfig;
  entry: ChannelPool;
  status?: ChannelPoolStatus;
}) {
  const key = poolKeyOf(entry);
  const shared = isShared(entry);
  const pool = shared ? doc.pools.find((p) => p.key === key) : entry;
  const sharedExists = doc.pools.some((p) => p.key === key);
  const users = channelUsage(doc, ch, key);
  const filler = doc.settings.fillerQuery;
  const fillerReplaced = key === FILLER && !!filler;
  const hidden = (k: string) => (
    <>
      <Hidden name="channel" value={ch.number} />
      <Hidden name={k} value={key} />
    </>
  );
  if (!pool) return null; // a shared pool that no longer exists: validation keeps this from being saved

  return (
    <Disclosure
      title={<span className="font-mono text-sm">{key}</span>}
      meta={pool.note || <span className="font-mono text-xs">{pool.query}</span>}
      badges={
        <>
          {shared ? <Badge>shared</Badge> : sharedExists ? <Badge tone="info">own version</Badge> : <Badge tone="info">channel only</Badge>}
          <Badge>{ORDER_LABEL[pool.order]}</Badge>
          {pool.kind === "collection" && <Badge tone="info">collection</Badge>}
          {pool.query.includes(TEAMS_PLACEHOLDER) && <Badge tone="info">{"{teams}"}: shows only</Badge>}
          {fillerReplaced ? (
            <Badge tone="info">replaced by Settings</Badge>
          ) : (
            users.length === 0 && key !== FILLER && <Badge tone="warn">unused</Badge>
          )}
          <PoolStatusBadge status={status} />
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {fillerReplaced && (
          <Notice tone="ok">
            Settings → Filler is set, so this channel closes its gaps with <Code>{filler}</Code> instead of this query.
          </Notice>
        )}
        {key === FILLER && !filler && <p className="text-xs text-zinc-500">Short clips that close gaps between programmes exactly.</p>}
        <p className="text-sm text-zinc-500">{users.length ? `Used by ${users.join(", ")}.` : "Nothing on this channel airs it."}</p>

        {shared ? (
          <>
            <Facts items={[["Plays", <Code key="q">{pool.query}</Code>]]} />
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/library/pools" className="text-sm font-medium underline">
                Edit on the Pools page
              </Link>
              <form action={customisePool}>
                {hidden("key")}
                <Submit tone="quiet">Use a different version on this channel</Submit>
              </form>
            </div>
          </>
        ) : (
          <>
            <PoolForm
              action={savePool}
              pool={pool}
              hidden={{ channel: ch.number, original: key }}
              libraries={knownLibraries(doc)}
              submitLabel="Save pool"
            />
            <form action={sharedExists ? useSharedPool : sharePool} className="flex flex-wrap items-center gap-3">
              {hidden("key")}
              <Submit tone="quiet">{sharedExists ? "Go back to the shared version" : "Share with other channels"}</Submit>
              <span className="text-xs text-zinc-500">
                {sharedExists
                  ? "Drops this channel's version; it keeps its place in the list."
                  : "Moves it to the Pools page so any channel can pick it."}
              </span>
            </form>
          </>
        )}
        <form action={deletePool}>
          {hidden("original")}
          <Submit tone="danger">Remove from this channel</Submit>
        </form>
      </div>
    </Disclosure>
  );
}

function DaypartForm({
  channel,
  pools,
  daypart,
  index,
  airable,
}: {
  channel: string;
  pools: (string | { value: string; label: string })[];
  airable: (string | { value: string; label: string })[];
  daypart?: DaypartConfig;
  index?: number;
}) {
  return (
    <form action={saveDaypart} className="flex flex-col gap-3">
      <Hidden name="channel" value={channel} />
      <Hidden name="index" value={index ?? ""} />
      <Grid cols={4}>
        <Field label="From hour" name="start" type="number" min={0} max={30} defaultValue={daypart?.start} placeholder="6" />
        <Field label="To hour" name="end" type="number" min={0} max={30} defaultValue={daypart?.end} placeholder="12" />
        <Field label="Label" name="label" defaultValue={daypart?.label} mono placeholder="MORNING" />
        <div />
        <Select label="Pool or show" name="pool" options={airable} defaultValue={daypart?.pool} />
        <Select label="Fallback when it runs out" name="fallback" options={pools} defaultValue={daypart?.fallback} />
      </Grid>
      <div>
        <Submit tone={daypart ? "quiet" : "primary"}>{daypart ? "Save daypart" : "Add daypart"}</Submit>
      </div>
    </form>
  );
}

const DAY_LABELS: Record<(typeof WEEKDAYS)[number], string> = { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" };

/** "daily", or the days it airs: "Mon, Thu". */
const showDays = (a: AnchoredShowConfig) => (a.days.length ? a.days.map((d) => DAY_LABELS[d]).join(", ") : "daily");

function AnchoredForm({
  channel,
  pools,
  show,
  index,
}: {
  channel: string;
  pools: (string | { value: string; label: string })[];
  show?: AnchoredShowConfig;
  index?: number;
}) {
  return (
    <form action={saveAnchoredShow} className="flex flex-col gap-3">
      <Hidden name="channel" value={channel} />
      <Hidden name="index" value={index ?? ""} />
      <Grid cols={3}>
        <Select label="Pool or show" name="pool" options={pools} defaultValue={show?.pool} />
        <Field label="Local time" name="time" type="time" defaultValue={show?.time} />
      </Grid>
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-medium">Days</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {/* Monday first, as a week reads */}
          {[...WEEKDAYS.slice(1), WEEKDAYS[0]].map((d) => (
            <Check key={d} name="days" value={d} label={DAY_LABELS[d]} defaultChecked={show?.days.includes(d) ?? false} />
          ))}
        </div>
        <p className="text-xs text-zinc-500">None ticked: every day. Some ticked: only those days (a weekly show).</p>
      </fieldset>
      <Check name="slidesAfterLive" label="Slide to after the recap when a live block covers it" defaultChecked={show?.slidesAfterLive ?? true} />
      <div>
        <Submit tone={show ? "quiet" : "primary"}>{show ? "Save show" : "Add show"}</Submit>
      </div>
    </form>
  );
}
