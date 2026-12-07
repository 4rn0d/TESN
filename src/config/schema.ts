import { z } from "zod";
import { DEFAULT_CLASSIFICATION, DEFAULT_LIVE_SHOWS, DEFAULT_REGIONS, DEFAULT_SHOWS } from "./defaults";
import { hoistSharedPools, isShared, poolKeyOf, resolvePools } from "./pool-refs";

// The config document: what YAML export/import carries, and what every editor
// validates against. Field names are the app's; tools/check_config.py maps
// them back to the old scripts' constants.

const key = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]*$/, "Use UPPER_SNAKE_CASE (e.g. LIVE_EMEA)");
const hour = z.number().int().min(0).max(30); // 23 -> 30 = overnight until 06:00
const minutes = z.number().int().min(0).max(24 * 60);
const optionalText = z
  .string()
  .trim()
  .nullable()
  .transform((v) => (v ? v : null));
/** A JavaScript regular expression, matched case-insensitively against vlr event titles. */
const pattern = z
  .string()
  .trim()
  .min(1)
  .refine(
    (p) => {
      try {
        new RegExp(p, "i");
        return true;
      } catch {
        return false;
      }
    },
    { message: "Not a valid regular expression" },
  );
const tier = z.number().int().min(1).max(5);
const regionKey = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]*$/, "Use lowercase letters, digits and _ (e.g. emea)");

export const POOL_ORDERS = ["shuffle", "chronological"] as const;
export const POOL_KINDS = ["search", "collection"] as const;
export const CHANNEL_ROLES = ["vct", "main_event"] as const;
export const GRAPHICS_WHEN = ["postgame", "live", "always"] as const;

export const settingsSchema = z.object({
  vlrApiUrl: z.url(),
  ersatztvUrl: z.url(),
  dispatcharrUrl: z.union([z.url(), z.literal("")]).refine((v) => !v.startsWith("https://"), {
    message: "Dispatcharr must be plain http:// (https relays fail in ErsatzTV)",
  }),
  /** Folder of ErsatzTV's Remote Streams library, as seen on its host (relay set-up helper only). */
  remoteStreamsDir: z.string().trim().default(""),
  /**
   * Folder of downloaded videos with an .nfo beside each (e.g. a YouTube
   * downloader's), as mounted into TESN Control. Set: the guide shows such a
   * video as an episode of its channel (src/runtime/video-index.ts).
   */
  videosDir: z.string().trim().default(""),
  /**
   * ErsatzTV search for the short clips (ads, bumpers) that close gaps exactly.
   * Set: replaces every channel's FILLER pool. Empty: each channel's own.
   */
  fillerQuery: z.string().trim().default(""),
  /**
   * Stream of an ErsatzTV channel that plays only ads (e.g. http://<ersatztv>:8409/iptv/channel/198.ts).
   * Set: relays go through TESN Control, which plays it until the broadcast's
   * Twitch channel is online, then switches to the live stream. Empty: relays
   * point straight at Dispatcharr.
   */
  adsStreamUrl: z
    .string()
    .trim()
    .default("")
    .refine((v) => v === "" || /^https?:\/\/[^\s/]+/.test(v), { message: "Ads stream: a full http:// URL, or empty" }),
  /**
   * Programmes on the day grid start on these marks (15 = :00, :15, :30, :45):
   * filler runs from each programme's end to the next mark. 0 = back to back.
   */
  alignMinutes: z
    .number()
    .int()
    .refine((v) => v === 0 || (v > 0 && 60 % v === 0), { message: "Use 0 or a number of minutes that divides an hour (5, 10, 15, 20, 30, 60)" })
    .default(15),
  timezone: z.string().refine(
    (tz) => {
      try {
        new Intl.DateTimeFormat("en", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    },
    { message: "Unknown time zone (e.g. America/Toronto)" },
  ),
});

export const timingSchema = z.object({
  preshowMinutes: minutes,
  boMinutes: z.record(z.string().regex(/^\d+$/, "Best-of must be a number"), minutes),
  overrunBufferMinutes: minutes,
  recapMinutes: minutes,
});

export const liveWatchSchema = z.object({
  offlineChecks: z.number().int().min(1).max(20),
  minLiveMinutes: minutes,
});

export const feedSchema = z.object({
  /** Internal name ErsatzTV declares the relay under (generated, e.g. LIVE_EMEA). */
  liveKey: key,
  suffix: z.string(),
  channels: z.array(z.string().trim().min(1)).min(1, "List at least one official channel"),
  twitch: optionalText,
  language: z.string().trim().min(2).default("en"),
  /** ErsatzTV search that finds this broadcast's relay (remote stream), e.g. library_id:24 AND title:"VCT EMEA". */
  relaySearch: optionalText.default(null),
  dispatcharrUuid: optionalText,
  remoteStreamYaml: optionalText,
});

// ---- events: discovered from vlrggapi, classified by rules ---------------------

/** Ordered: the first rule whose pattern matches the vlr title gives the tier. */
export const tierRuleSchema = z.object({ pattern, tier });

export const classificationSchema = z.object({
  /** Events whose title doesn't match are never considered (Spike Series, EVC…). */
  include: pattern,
  /** Tiers 1..minLiveTier go live (plan §5 rule 5: T4 and up). */
  minLiveTier: tier,
  tierRules: z.array(tierRuleSchema),
});

/**
 * Part of a region with its own broadcasts, e.g. Brazil in the Americas: the
 * Americas broadcast only shows North America, so Brazil qualifiers mustn't
 * air on it. Ordered: the first sub-region whose pattern matches the title.
 */
export const subregionSchema = z.object({
  key: regionKey,
  name: z.string().trim().min(1),
  pattern,
  /** Also air on the region's broadcasts (after its own). */
  useRegionBroadcasts: z.boolean().default(false),
  broadcasts: z.array(feedSchema).default([]),
});

/** Ordered: the first region whose pattern matches the title. Lower rank = more important. */
export const regionSchema = z.object({
  key: regionKey,
  name: z.string().trim().min(1),
  rank: z.number().int().min(0),
  pattern,
  /** Official broadcasts for the region's events that match no sub-region, in matching order. */
  broadcasts: z.array(feedSchema),
  subregions: z.array(subregionSchema).default([]),
});

/** Manual corrections for one vlr event. Everything else is automatic. */
export const eventOverrideSchema = z.object({
  vlrEventId: z.number().int().positive(),
  ignore: z.boolean(),
  title: optionalText,
  tier: tier.nullable(),
  region: regionKey.nullable(),
  /** Extra feeds for this event only (after the region's broadcasts), e.g. a Red Bull co-broadcast. */
  extraFeeds: z.array(feedSchema),
});

export const poolSchema = z.object({
  key,
  kind: z.enum(POOL_KINDS),
  query: z.string().trim().min(1),
  order: z.enum(POOL_ORDERS),
  /** What the pool is for, shown in the UI only. */
  note: z.string().trim().default(""),
});

/** A channel's pool: a shared pool's key (the config's `pools`), or a full pool of its own. */
export const channelPoolSchema = z.union([key, poolSchema]);

export const daypartSchema = z
  .object({
    start: hour,
    end: hour,
    label: z.string().trim().min(1),
    pool: key,
    fallback: key,
  })
  .refine((d) => d.end > d.start, { message: "End hour must be after the start hour" });

/** Weekdays as stored in the config, Sunday first (= Date.getUTCDay()). */
export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export const anchoredShowSchema = z.object({
  pool: key,
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM"),
  slidesAfterLive: z.boolean(),
  /** Days it airs (local); empty = every day. */
  days: z
    .array(z.enum(WEEKDAYS))
    .default([])
    .transform((d) => WEEKDAYS.filter((w) => d.includes(w))),
});

// ---- custom shows ---------------------------------------------------------------

export const SHOW_MODES = ["count", "minutes", "fill"] as const;
export const SHOW_ENDINGS = ["ads", "cut", "bumper", "overrun"] as const;
export const SHOW_BREAKS_BETWEEN = ["none", "items", "segments"] as const;
export const SHOW_CONDITIONS = ["always", "matchesToday", "matchesYesterday", "liveToday", "poolHasItems"] as const;
/** In a pool's query: replaced, per day, by that day's teams (title:"A" OR title:"B"). Such pools are for shows only. */
export const TEAMS_PLACEHOLDER = "{teams}";
/** Declared on every channel by TESN Control (its own POSTGAME pool, else its RECAP query). */
export const IMPLICIT_POOLS = ["FILLER", "POSTGAME"] as const;

/** One part of a show's rundown: items from one of the airing channel's pools. */
export const showSegmentSchema = z.object({
  pool: key,
  /** count: n items · minutes: n minutes of whole items · fill: until the show's end. */
  mode: z.enum(SHOW_MODES),
  n: z.number().int().min(1).max(24 * 60).default(1),
  /** When the pool has nothing next; null = the placement's (the daypart's fallback, the recap's). */
  fallback: key.nullable().default(null),
});

/**
 * A show: one guide entry with its own rundown and ad breaks. Placed by a
 * daypart or an anchored show naming its key, or around live blocks (liveShows).
 */
export const showSchema = z.object({
  key,
  /** Guide title. Templates: {date} {teams} {block} (around live blocks). */
  title: z.string().trim().min(1),
  /** Guide text. Templates: {date} {teams} {matches} {matchesYesterday} {block}. */
  description: z.string().trim().default(""),
  categories: z.array(z.string().trim().min(1)).default([]),
  /** Length when anchored at a time (on the grid and around live blocks, the slot decides). */
  minutes: z.number().int().min(1).max(24 * 60).default(60),
  rundown: z.array(showSegmentSchema).min(1, "A show needs at least one segment"),
  /** Whole ads (Settings → Filler), each break between min and max seconds. */
  breaks: z
    .object({
      between: z.enum(SHOW_BREAKS_BETWEEN).default("none"),
      minSeconds: z.number().int().min(0).max(1800).default(60),
      maxSeconds: z.number().int().min(0).max(1800).default(90),
    })
    .default({ between: "none", minSeconds: 60, maxSeconds: 90 }),
  /** The last gap: ads cut at the end · the last item cut · a bumper ("Up next") · one more item past the end. */
  ending: z.enum(SHOW_ENDINGS).default("ads"),
  bumperPool: key.nullable().default(null),
  /** When it can air; else `otherwise` (another show) airs, or the placement's plain pool. */
  when: z.enum(SHOW_CONDITIONS).default("always"),
  otherwise: key.nullable().default(null),
  /** Graphics preset (Graphics page) on for the whole show. */
  graphics: optionalText.default(null),
});

/** Shows around live blocks. */
export const liveShowsSchema = z.object({
  /** Before each live block (not a "(continued)" one), ending at its start. null = none. */
  pregame: key.nullable().default(null),
  pregameMinutes: z.number().int().min(5).max(180).default(30),
  /** After live coverage stops (Timing → recap minutes). null = no recap. */
  recap: key.nullable().default("VCT_RECAP"),
  /** The rest of a slot whose broadcast ended early, under the block's guide entry. */
  postgame: key.default("POST_GAME"),
});

/** The pools a show (and the shows it falls back to) draws from. */
export function showPools(show: ShowConfig, shows: ShowConfig[]): string[] {
  const out = new Set<string>();
  const seen = new Set<string>();
  for (let s: ShowConfig | undefined = show; s && !seen.has(s.key); s = shows.find((x) => x.key === s!.otherwise)) {
    seen.add(s.key);
    for (const seg of s.rundown) {
      out.add(seg.pool);
      if (seg.fallback) out.add(seg.fallback);
    }
    if (s.ending === "bumper" && s.bumperPool) out.add(s.bumperPool);
  }
  return [...out];
}

export const channelSchema = z.object({
  number: z.string().trim().regex(/^\d+$/, "Channel number must be digits"),
  name: z.string().trim().min(1),
  role: z.enum(CHANNEL_ROLES),
  liveKeys: z.array(key),
  /** In declaration order (ErsatzTV seeds each pool's shuffle with its index). */
  pools: z.array(channelPoolSchema),
  dayparts: z.array(daypartSchema),
  anchoredShows: z.array(anchoredShowSchema),
});

export const graphicsSchema = z.object({
  name: z.string().trim().min(1),
  when: z.enum(GRAPHICS_WHEN),
  elements: z.array(z.string().trim().min(1)),
  variables: z.record(z.string(), z.string()),
  options: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
});

/**
 * Import convenience: a file may leave out the classification rules, and list
 * a standard region by key only ({key: americas, broadcasts: [...]}); the
 * defaults fill the rest. Exports always write everything out.
 */
function fillDefaults(input: unknown): unknown {
  if (!input || typeof input !== "object") return input;
  const doc = { ...(input as Record<string, unknown>) };
  doc.classification ??= DEFAULT_CLASSIFICATION;
  doc.eventOverrides ??= [];
  doc.graphics ??= [];
  doc.shows ??= DEFAULT_SHOWS;
  doc.liveShows ??= DEFAULT_LIVE_SHOWS;
  // before shared pools: identical pools across channels become shared
  if (doc.pools === undefined && Array.isArray(doc.channels)) return fillRegions(hoistSharedPools(doc));
  return fillRegions(doc);
}

function fillRegions(doc: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(doc.regions)) doc.regions = DEFAULT_REGIONS;
  else
    doc.regions = doc.regions.map((r: unknown) => {
      const key = r && typeof r === "object" ? (r as { key?: unknown }).key : undefined;
      const base = DEFAULT_REGIONS.find((d) => d.key === key);
      return base ? { ...base, ...(r as object) } : r;
    });
  return doc;
}

export const configSchema = z.preprocess(fillDefaults, z
  .object({
    version: z.literal(2, { message: "This file is from an older TESN Control (version 1); re-create it from the scripts or the sample" }),
    settings: settingsSchema,
    timing: timingSchema,
    liveWatch: liveWatchSchema,
    classification: classificationSchema,
    regions: z.array(regionSchema),
    eventOverrides: z.array(eventOverrideSchema),
    /** Shared pools: any channel can list them by key. */
    pools: z.array(poolSchema),
    channels: z.array(channelSchema),
    graphics: z.array(graphicsSchema),
    shows: z.array(showSchema),
    liveShows: liveShowsSchema,
  })
  .superRefine((doc, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const dup = <T>(items: T[], f: (t: T) => string) => {
      const seen = new Set<string>();
      return items.map(f).filter((k) => (seen.has(k) ? true : (seen.add(k), false)));
    };

    for (const k of dup(doc.regions, (r) => r.key)) issue(["regions"], `region ${k} is defined twice`);
    doc.regions.forEach((r, ri) => {
      for (const k of dup(r.subregions, (s) => s.key))
        issue(["regions", ri, "subregions"], `${r.name}: sub-region ${k} is defined twice`);
    });
    const regionKeys = new Set(doc.regions.map((r) => r.key));
    for (const id of dup(doc.eventOverrides, (o) => String(o.vlrEventId)))
      issue(["eventOverrides"], `vlr event ${id} has two override entries`);
    doc.eventOverrides.forEach((o, i) => {
      if (o.region && !regionKeys.has(o.region))
        issue(["eventOverrides", i], `event ${o.vlrEventId}: unknown region ${o.region}`);
    });
    const feedKeys = allFeeds(doc).map((f) => f.liveKey);
    for (const k of dup(feedKeys, (k) => k)) issue(["regions"], `live key ${k} is used by two feeds`);
    for (const n of dup(doc.channels, (c) => c.number)) issue(["channels"], `channel ${n} is listed twice`);
    for (const n of dup(doc.graphics, (g) => g.name)) issue(["graphics"], `graphics preset "${n}" is listed twice`);

    // shows
    const showsByKey = new Map(doc.shows.map((s) => [s.key, s]));
    for (const k of dup(doc.shows, (s) => s.key)) issue(["shows"], `show ${k} is defined twice`);
    const allPoolKeys = new Set([...doc.pools.map((p) => p.key), ...doc.channels.flatMap((c) => c.pools.map(poolKeyOf)), ...IMPLICIT_POOLS]);
    const presets = new Set(doc.graphics.map((g) => g.name));
    doc.shows.forEach((s, si) => {
      const at = ["shows", si];
      if (allPoolKeys.has(s.key)) issue(at, `show ${s.key} has the name of a pool; rename the show`);
      if (s.breaks.minSeconds > s.breaks.maxSeconds) issue(at, `show ${s.key}: breaks' minimum is above their maximum`);
      if (s.ending === "bumper" && !s.bumperPool) issue(at, `show ${s.key}: a bumper ending needs a bumper pool`);
      if (s.graphics && !presets.has(s.graphics)) issue(at, `show ${s.key}: no graphics preset "${s.graphics}"`);
      if (s.otherwise) {
        if (!showsByKey.has(s.otherwise)) issue(at, `show ${s.key}: "otherwise" names unknown show ${s.otherwise}`);
        // otherwise chains must end
        const seen = new Set([s.key]);
        for (let o = showsByKey.get(s.otherwise); o; o = o.otherwise ? showsByKey.get(o.otherwise) : undefined) {
          if (seen.has(o.key)) {
            issue(at, `show ${s.key}: its "otherwise" shows loop back (${[...seen, o.key].join(" → ")})`);
            break;
          }
          seen.add(o.key);
        }
      }
    });
    for (const [field, k] of [["pregame", doc.liveShows.pregame], ["recap", doc.liveShows.recap], ["postgame", doc.liveShows.postgame]] as const)
      if (k && !showsByKey.has(k)) issue(["liveShows", field], `live shows: ${field} names unknown show ${k}`);

    const feedsByKey = new Map(allFeeds(doc).map((f) => [f.liveKey, f]));
    for (const k of dup(doc.pools, (p) => p.key)) issue(["pools"], `shared pool ${k} is defined twice`);
    doc.pools.forEach((p, pi) => {
      if (feedsByKey.has(p.key)) issue(["pools", pi], `shared pool ${p.key} has the name of a live feed; rename the pool`);
    });
    const library = new Set(doc.pools.map((p) => p.key));
    doc.channels.forEach((c, ci) => {
      for (const k of c.liveKeys) {
        const f = feedsByKey.get(k);
        if (!f) issue(["channels", ci, "liveKeys"], `channel ${c.number}: no feed has live key ${k}`);
        // the planner declares the relay under the live key: it needs the search
        else if (!f.relaySearch)
          issue(["channels", ci, "liveKeys"], `channel ${c.number} carries ${k}, which has no relay search yet: set it on the broadcast first`);
      }
      for (const p of c.pools) {
        if (isShared(p)) {
          if (!library.has(p)) issue(["channels", ci, "pools"], `channel ${c.number}: shared pool ${p} doesn't exist`);
        } else if (feedsByKey.has(p.key))
          issue(["channels", ci, "pools"], `channel ${c.number}: pool ${p.key} has the name of a live feed; rename the pool`);
      }
      for (const k of dup(c.pools, poolKeyOf))
        issue(["channels", ci, "pools"], `channel ${c.number}: pool ${k} is listed twice`);
      const resolved = resolvePools(c, doc.pools);
      const pools = new Set(resolved.map((p) => p.key));
      const templated = new Set(resolved.filter((p) => p.query.includes(TEAMS_PLACEHOLDER)).map((p) => p.key));
      const available = new Set([...pools, ...IMPLICIT_POOLS]);
      /** A show placed on this channel: every pool it (or a fallback show) draws from is the channel's. */
      const checkShow = (key: string, path: (string | number)[], where: string) => {
        const s = showsByKey.get(key);
        if (!s) return;
        for (const p of showPools(s, doc.shows))
          if (!available.has(p)) issue(path, `channel ${c.number}: ${where} airs show ${key}, which uses pool ${p}: add it to the channel, or make it a shared pool`);
      };
      c.dayparts.forEach((d, di) => {
        if (!pools.has(d.pool) && !showsByKey.has(d.pool))
          issue(["channels", ci, "dayparts", di], `channel ${c.number}: daypart "${d.label}" uses unknown pool or show ${d.pool}`);
        if (!pools.has(d.fallback))
          issue(["channels", ci, "dayparts", di], `channel ${c.number}: daypart "${d.label}" uses unknown pool ${d.fallback}`);
        for (const p of [d.pool, d.fallback])
          if (templated.has(p))
            issue(["channels", ci, "dayparts", di], `channel ${c.number}: daypart "${d.label}": pool ${p} has ${TEAMS_PLACEHOLDER} in its query, so it can only be used in a show`);
        checkShow(d.pool, ["channels", ci, "dayparts", di], `daypart "${d.label}"`);
      });
      if (c.liveKeys.length && doc.liveShows.pregame)
        checkShow(doc.liveShows.pregame, ["liveShows"], "the pre-game slot");
      const sorted = [...c.dayparts].sort((a, b) => a.start - b.start);
      sorted.slice(1).forEach((d, i) => {
        const prev = sorted[i];
        if (d.start < prev.end)
          issue(
            ["channels", ci, "dayparts"],
            `channel ${c.number}: dayparts "${prev.label}" (${prev.start}–${prev.end}) and "${d.label}" (${d.start}–${d.end}) overlap`,
          );
      });
      c.anchoredShows.forEach((a, ai) => {
        if (!pools.has(a.pool) && !showsByKey.has(a.pool))
          issue(["channels", ci, "anchoredShows", ai], `channel ${c.number}: anchored show uses unknown pool or show ${a.pool}`);
        if (templated.has(a.pool))
          issue(["channels", ci, "anchoredShows", ai], `channel ${c.number}: pool ${a.pool} has ${TEAMS_PLACEHOLDER} in its query, so it can only be used in a show`);
        checkShow(a.pool, ["channels", ci, "anchoredShows", ai], `the ${a.time} anchored show`);
      });
    });
    if (doc.channels.filter((c) => c.role === "vct").length > 1)
      issue(["channels"], "Only one channel can have the VCT role");
  }));

/** Every feed in the config: regional broadcasts, then per-event extra feeds. */
export function allFeeds(doc: Pick<ConfigDoc, "regions" | "eventOverrides">): FeedConfig[] {
  return [
    ...doc.regions.flatMap((r) => [...r.broadcasts, ...r.subregions.flatMap((s) => s.broadcasts)]),
    ...doc.eventOverrides.flatMap((o) => o.extraFeeds),
  ];
}

export type ConfigDoc = z.infer<typeof configSchema>;
export type SubregionConfig = z.infer<typeof subregionSchema>;
export type Settings = z.infer<typeof settingsSchema>;
export type Timing = z.infer<typeof timingSchema>;
export type LiveWatch = z.infer<typeof liveWatchSchema>;
export type Classification = z.infer<typeof classificationSchema>;
export type TierRule = z.infer<typeof tierRuleSchema>;
export type RegionConfig = z.infer<typeof regionSchema>;
export type EventOverride = z.infer<typeof eventOverrideSchema>;
export type FeedConfig = z.infer<typeof feedSchema>;
export type ChannelConfig = z.infer<typeof channelSchema>;
export type PoolConfig = z.infer<typeof poolSchema>;
export type DaypartConfig = z.infer<typeof daypartSchema>;
export type AnchoredShowConfig = z.infer<typeof anchoredShowSchema>;
export type GraphicsConfig = z.infer<typeof graphicsSchema>;
export type ShowConfig = z.infer<typeof showSchema>;
export type ShowSegmentConfig = z.infer<typeof showSegmentSchema>;
export type LiveShowsConfig = z.infer<typeof liveShowsSchema>;

/** Readable one-line-per-problem summary of a zod error. */
export function describeIssues(error: z.ZodError): string[] {
  return error.issues.map((i) => {
    const path = i.path.join(".");
    return path && i.code !== "custom" ? `${path}: ${i.message}` : i.message;
  });
}
