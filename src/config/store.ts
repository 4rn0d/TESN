import { asc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as t from "@/db/schema";
import { z } from "zod";
import {
  classificationSchema,
  configSchema,
  describeIssues,
  liveShowsSchema,
  liveWatchSchema,
  poolSchema,
  showSchema,
  regionSchema,
  subregionSchema,
  settingsSchema,
  timingSchema,
  type AnchoredShowConfig,
  type ConfigDoc,
  type FeedConfig,
  type RegionConfig,
} from "./schema";
import {
  DEFAULT_CLASSIFICATION,
  DEFAULT_LIVE_SHOWS,
  DEFAULT_LIVE_WATCH,
  DEFAULT_SHOWS,
  DEFAULT_REGIONS,
  DEFAULT_SETTINGS,
  DEFAULT_TIMING,
} from "./defaults";
import { hoistSharedPools } from "./pool-refs";
import { ensureChannelPools } from "./pools";

export * from "./defaults";

/** A region as stored in settings: its broadcasts (and its sub-regions') live in the broadcast table. */
const regionFields = ({ key, name, rank, pattern, subregions }: RegionConfig) => ({
  key,
  name,
  rank,
  pattern,
  subregions: subregions.map(({ key, name, pattern, useRegionBroadcasts }) => ({ key, name, pattern, useRegionBroadcasts })),
});
const regionsWithoutBroadcasts = z.array(
  regionSchema
    .omit({ broadcasts: true, subregions: true })
    // saved before sub-regions existed: absent, and filled from the defaults
    .extend({ subregions: z.array(subregionSchema.omit({ broadcasts: true })).optional() }),
);

type Db = ReturnType<typeof getDb>;

const toFeed = (f: typeof t.broadcast.$inferSelect): FeedConfig => ({
  liveKey: f.liveKey,
  suffix: f.suffix,
  channels: f.channels,
  twitch: f.twitch,
  language: f.language,
  relaySearch: f.relaySearch,
  dispatcharrUuid: f.dispatcharrUuid,
  remoteStreamYaml: f.remoteStreamYaml,
});

function readGroup<T>(db: Db, key: string, schema: { parse(v: unknown): T }, fallback: T): T {
  const row = db.select().from(t.settings).where(eq(t.settings.key, key)).get();
  if (!row) return fallback;
  return schema.parse(JSON.parse(row.value));
}

/** The whole config as one document (what export writes and editors change). */
export function loadConfig(db: Db = getDb()): ConfigDoc {
  const overrides = db.select().from(t.eventOverride).orderBy(asc(t.eventOverride.position)).all();
  const feeds = db.select().from(t.broadcast).orderBy(asc(t.broadcast.position)).all();
  const channels = db.select().from(t.channel).orderBy(asc(t.channel.position)).all();
  const pools = db.select().from(t.pool).orderBy(asc(t.pool.position)).all();
  const dayparts = db.select().from(t.daypart).orderBy(asc(t.daypart.position)).all();
  const anchored = db.select().from(t.anchoredShow).orderBy(asc(t.anchoredShow.position)).all();
  const graphics = db.select().from(t.graphicsPreset).orderBy(asc(t.graphicsPreset.position)).all();

  const doc: ConfigDoc = {
    version: 2,
    settings: readGroup(db, "settings", settingsSchema, DEFAULT_SETTINGS),
    timing: readGroup(db, "timing", timingSchema, DEFAULT_TIMING),
    liveWatch: readGroup(db, "liveWatch", liveWatchSchema, DEFAULT_LIVE_WATCH),
    classification: readGroup(db, "classification", classificationSchema, DEFAULT_CLASSIFICATION),
    regions: readGroup(
      db,
      "regions",
      regionsWithoutBroadcasts,
      DEFAULT_REGIONS.map(regionFields),
    ).map((r) => ({
      ...r,
      broadcasts: feeds.filter((f) => f.regionKey === r.key && !f.subregionKey).map(toFeed),
      subregions: (r.subregions ?? DEFAULT_REGIONS.find((d) => d.key === r.key)?.subregions ?? []).map((s) => ({
        ...s,
        broadcasts: feeds.filter((f) => f.regionKey === r.key && f.subregionKey === s.key).map(toFeed),
      })),
    })),
    eventOverrides: overrides.map((o) => ({
      vlrEventId: o.vlrEventId,
      ignore: o.ignore,
      title: o.title,
      tier: o.tier,
      region: o.region,
      extraFeeds: feeds.filter((f) => f.overrideId === o.id).map(toFeed),
    })),
    pools: readGroup(db, "pools", z.array(poolSchema), []),
    channels: channels.map((c) => ({
      number: c.number,
      name: c.name,
      role: c.role,
      liveKeys: c.liveKeys,
      pools: pools
        .filter((p) => p.channelId === c.id)
        .map((p) => (p.shared ? p.key : { key: p.key, kind: p.kind, query: p.query, order: p.order, note: p.note })),
      dayparts: dayparts
        .filter((d) => d.channelId === c.id)
        .map((d) => ({
          start: d.startHour,
          end: d.endHour,
          label: d.label,
          pool: d.poolKey,
          fallback: d.fallbackKey,
        })),
      anchoredShows: anchored
        .filter((a) => a.channelId === c.id)
        .map((a) => ({ pool: a.poolKey, time: a.time, slidesAfterLive: a.slidesAfterLive, days: a.days as AnchoredShowConfig["days"] })),
    })),
    shows: readGroup(db, "shows", z.array(showSchema), DEFAULT_SHOWS),
    liveShows: readGroup(db, "liveShows", liveShowsSchema, DEFAULT_LIVE_SHOWS),
    graphics: graphics.map((g) => ({
      name: g.name,
      when: g.when,
      elements: g.elements,
      variables: g.variables,
      options: g.options,
    })),
  };
  // saved before shared pools: nothing in "pools" yet, so share what's identical (stored on the next save)
  const hasLibrary = !!db.select().from(t.settings).where(eq(t.settings.key, "pools")).get();
  return hasLibrary ? doc : hoistSharedPools(doc);
}

export type SaveResult = { ok: true; doc: ConfigDoc } | { ok: false; errors: string[] };

/**
 * Validate and write the whole config in one transaction.
 * Config rows are replaced wholesale (the config is small). From P2 on, runtime
 * tables will reference feeds/channels: switch this to upserts by natural key
 * before adding such foreign keys. The vlr_event cache is runtime data and untouched.
 */
export function saveConfig(input: unknown, db: Db = getDb()): SaveResult {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: describeIssues(parsed.error) };
  const doc = parsed.data;

  db.transaction((tx) => {
    for (const [key, value] of [
      ["settings", doc.settings],
      ["timing", doc.timing],
      ["liveWatch", doc.liveWatch],
      ["classification", doc.classification],
      ["regions", doc.regions.map(regionFields)],
      ["shows", doc.shows],
      ["liveShows", doc.liveShows],
      ["pools", doc.pools],
    ] as const) {
      const json = JSON.stringify(value);
      const updatedAt = new Date().toISOString();
      tx.insert(t.settings)
        .values({ key, value: json, updatedAt })
        .onConflictDoUpdate({ target: t.settings.key, set: { value: json, updatedAt } })
        .run();
    }

    // children cascade from event_override / channel
    tx.delete(t.broadcast).run();
    tx.delete(t.eventOverride).run();
    tx.delete(t.channel).run();
    tx.delete(t.graphicsPreset).run();

    doc.regions.forEach((r) => {
      r.broadcasts.forEach((f, j) => tx.insert(t.broadcast).values({ regionKey: r.key, position: j, ...f }).run());
      r.subregions.forEach((s) =>
        s.broadcasts.forEach((f, j) =>
          tx.insert(t.broadcast).values({ regionKey: r.key, subregionKey: s.key, position: j, ...f }).run(),
        ),
      );
    });
    doc.eventOverrides.forEach((o, i) => {
      const { id } = tx
        .insert(t.eventOverride)
        .values({ position: i, vlrEventId: o.vlrEventId, ignore: o.ignore, title: o.title, tier: o.tier, region: o.region })
        .returning({ id: t.eventOverride.id })
        .get();
      o.extraFeeds.forEach((f, j) => tx.insert(t.broadcast).values({ overrideId: id, position: j, ...f }).run());
    });

    doc.channels.forEach((c, i) => {
      const { id } = tx
        .insert(t.channel)
        .values({ position: i, number: c.number, name: c.name, role: c.role, liveKeys: c.liveKeys })
        .returning({ id: t.channel.id })
        .get();
      const library = new Map(doc.pools.map((p) => [p.key, p]));
      c.pools.forEach((p, j) => {
        const shared = typeof p === "string";
        const def = shared ? library.get(p)! : p;
        tx.insert(t.pool).values({ channelId: id, position: j, ...def, shared }).run();
      });
      c.dayparts.forEach((d, j) =>
        tx
          .insert(t.daypart)
          .values({
            channelId: id,
            position: j,
            startHour: d.start,
            endHour: d.end,
            label: d.label,
            poolKey: d.pool,
            fallbackKey: d.fallback,
          })
          .run(),
      );
      c.anchoredShows.forEach((a, j) =>
        tx
          .insert(t.anchoredShow)
          .values({
            channelId: id,
            position: j,
            poolKey: a.pool,
            time: a.time,
            slidesAfterLive: a.slidesAfterLive,
            days: a.days,
          })
          .run(),
      );
    });

    doc.graphics.forEach((g, i) => tx.insert(t.graphicsPreset).values({ position: i, ...g }).run());
  });

  return { ok: true, doc };
}

/**
 * Load, change, validate, save. The callback edits a copy of the document.
 * Channels then pick up the shared pools their dayparts and shows need.
 */
export function updateConfig(change: (doc: ConfigDoc) => void | string, db: Db = getDb()): SaveResult {
  const doc = structuredClone(loadConfig(db));
  const problem = change(doc);
  if (typeof problem === "string") return { ok: false, errors: [problem] };
  ensureChannelPools(doc);
  return saveConfig(doc, db);
}
