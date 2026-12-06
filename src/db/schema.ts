import { sql } from "drizzle-orm";
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

// Grouped settings stored as JSON: "settings", "timing", "liveWatch",
// "classification", "regions" (without their broadcasts)
// (shapes in src/config/schema.ts).
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(now),
});

// ---- Config (edited in the UI, exported as YAML) --------------------------

/** Manual corrections for one vlr event (everything else is classified automatically). */
export const eventOverride = sqliteTable("event_override", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  position: integer("position").notNull(),
  vlrEventId: integer("vlr_event_id").notNull().unique(),
  ignore: integer("ignore", { mode: "boolean" }).notNull(),
  title: text("title"),
  tier: integer("tier"),
  region: text("region"),
});

/**
 * A live feed: an official broadcast of a region (regionKey set), or an extra
 * feed of one event (overrideId set). Exactly one of the two is set.
 */
export const broadcast = sqliteTable("broadcast", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  regionKey: text("region_key"),
  // set for a sub-region's broadcast (with its regionKey), e.g. "brazil"
  subregionKey: text("subregion_key"),
  overrideId: integer("override_id").references(() => eventOverride.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  liveKey: text("live_key").notNull().unique(),
  suffix: text("suffix").notNull().default(""),
  // official channel ids ("twitch.tv/valorant_emea"); "*" = catch-all
  channels: text("channels", { mode: "json" }).notNull().$type<string[]>(),
  twitch: text("twitch"),
  language: text("language").notNull().default("en"),
  relaySearch: text("relay_search"),
  dispatcharrUuid: text("dispatcharr_uuid"),
  remoteStreamYaml: text("remote_stream_yaml"),
});

// ---- Runtime (not config, not exported) -------------------------------------

/** Events as last listed by vlrggapi /v2/events. */
export const vlrEvent = sqliteTable("vlr_event", {
  id: integer("id").primaryKey(), // vlr event id
  title: text("title").notNull(),
  status: text("status").notNull(), // ongoing | upcoming | completed
  regionCode: text("region_code"), // vlr flag code: us, eu, kr… (informational)
  dates: text("dates"),
  url: text("url"),
  firstSeen: text("first_seen").notNull().default(now),
  lastSeen: text("last_seen").notNull().default(now),
});

/**
 * Matches of the events TESN carries (/v2/events/matches), plus their stream
 * list from the light details call. Team names only: scores are never stored.
 */
export const vlrMatch = sqliteTable("vlr_match", {
  id: text("id").primaryKey(), // vlr match id
  eventId: integer("event_id").notNull(),
  timestamp: text("timestamp"), // "YYYY-MM-DD HH:MM:SS" UTC, as vlrggapi gives it
  series: text("series").notNull().default(""),
  team1: text("team1").notNull(),
  team2: text("team2").notNull(),
  status: text("status").notNull(),
  listedAt: text("listed_at").notNull(),
  // details: null until fetched; [] = fetched, none listed yet (TBD matchup)
  streams: text("streams", { mode: "json" }).$type<string[]>(),
  bestOf: integer("best_of"),
  detailsAt: text("details_at"),
  detailsError: text("details_error"),
});

/**
 * A channel ErsatzTV builds through tesn_render.py: created on its first plan
 * fetch. Only these channels are ever reset by the app, so 101/102 stay with
 * the scripts until their playout is switched to the renderer.
 */
export const renderChannel = sqliteTable("render_channel", {
  number: text("number").primaryKey(),
  lastFetchAt: text("last_fetch_at").notNull(),
  lastVersion: text("last_version").notNull(),
  lastFrom: text("last_from").notNull(),
  lastTo: text("last_to").notNull(),
  lastSteps: integer("last_steps").notNull(),
  // live stretches of the plan it was served (see src/runtime/plan-service.ts)
  liveSignature: text("live_signature", { mode: "json" }).notNull().$type<string[]>(),
  lastResetAt: text("last_reset_at"),
  lastResetReason: text("last_reset_reason"),
  lastResetResult: text("last_reset_result"),
  /** What the renderer found in each declared pool at its last build (pool key → ok | empty | failed). */
  poolStatus: text("pool_status", { mode: "json" }).$type<Record<string, PoolStatus>>(),
});

export type PoolStatus = "ok" | "empty" | "failed";

/** A broadcast that went offline before its planned end (live-end watch). Key: "block title|YYYY-MM-DD". */
export const liveEnd = sqliteTable("live_end", {
  key: text("key").primaryKey(),
  liveKey: text("live_key").notNull(),
  endedAt: text("ended_at").notNull(), // ISO instant
  plannedEnd: text("planned_end").notNull(),
  createdAt: text("created_at").notNull().default(now),
});

/** Worker job runs (last few hundred kept). */
export const jobRun = sqliteTable("job_run", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  job: text("job").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at").notNull(),
  ok: integer("ok", { mode: "boolean" }).notNull(),
  message: text("message").notNull(),
});

export const channel = sqliteTable("channel", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  position: integer("position").notNull(),
  number: text("number").notNull().unique(),
  name: text("name").notNull(),
  role: text("role", { enum: ["vct", "main_event"] }).notNull(),
  liveKeys: text("live_keys", { mode: "json" }).notNull().$type<string[]>(),
});

export const pool = sqliteTable(
  "pool",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    channelId: integer("channel_id")
      .notNull()
      .references(() => channel.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    key: text("key").notNull(),
    kind: text("kind", { enum: ["search", "collection"] }).notNull(),
    query: text("query").notNull(),
    order: text("order", { enum: ["shuffle", "chronological"] }).notNull(),
    note: text("note").notNull().default(""),
    /** A shared pool listed by key (the library is in settings "pools"); kind/query/order are a copy. */
    shared: integer("shared", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [uniqueIndex("pool_channel_key").on(t.channelId, t.key)],
);

export const daypart = sqliteTable("daypart", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channel_id")
    .notNull()
    .references(() => channel.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  startHour: integer("start_hour").notNull(),
  endHour: integer("end_hour").notNull(),
  label: text("label").notNull(),
  poolKey: text("pool_key").notNull(),
  fallbackKey: text("fallback_key").notNull(),
});

export const anchoredShow = sqliteTable("anchored_show", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  channelId: integer("channel_id")
    .notNull()
    .references(() => channel.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  poolKey: text("pool_key").notNull(),
  time: text("time").notNull(),
  slidesAfterLive: integer("slides_after_live", { mode: "boolean" }).notNull(),
  /** JSON array of weekdays ("mon"…); [] = every day. */
  days: text("days", { mode: "json" }).$type<string[]>().notNull().default([]),
});

export const graphicsPreset = sqliteTable("graphics_preset", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  position: integer("position").notNull(),
  name: text("name").notNull().unique(),
  when: text("when", { enum: ["postgame", "live", "always"] }).notNull(),
  elements: text("elements", { mode: "json" }).notNull().$type<string[]>(),
  variables: text("variables", { mode: "json" }).notNull().$type<Record<string, string>>(),
  options: text("options", { mode: "json" })
    .notNull()
    .$type<Record<string, string | number | boolean>>(),
});

// Login is method-agnostic: password today, OIDC later (optional, configurable).
// passwordHash is null for accounts that only sign in through an external provider.
export const user = sqliteTable("user", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash"),
  createdAt: text("created_at").notNull().default(now),
});

// The cookie holds a random token; only its SHA-256 is stored here.
export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  method: text("method").notNull().default("password"),
  createdAt: text("created_at").notNull().default(now),
  expiresAt: text("expires_at").notNull(),
});
