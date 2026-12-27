"use server";
import fs from "node:fs/promises";
import path from "node:path";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth/dal";
import { parseConfigText } from "./io";
import { parseRundown } from "./rundown";
import {
  allFeeds,
  SHOW_BREAKS_BETWEEN,
  SHOW_CONDITIONS,
  SHOW_ENDINGS,
  WEEKDAYS,
  type ChannelConfig,
  type ConfigDoc,
  type EventOverride,
  type FeedConfig,
  type PoolConfig,
  type ShowConfig,
} from "./schema";
import { channelUsage, isShared, poolKeyOf, showsUsing } from "./pools";
import { loadConfig, saveConfig, updateConfig, type SaveResult } from "./store";
import { isSafeTitle, relayUrl, remoteStreamUrl, remoteStreamYaml, searchedTitle } from "@/relay/remote-stream";
import { appBaseUrl } from "@/runtime/app-url";
import { getServiceToken } from "@/runtime/token";

// ---- form helpers --------------------------------------------------------------

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const raw = (f: FormData, k: string) => String(f.get(k) ?? ""); // keeps spaces (suffix, separator)
const num = (f: FormData, k: string) => (str(f, k) === "" ? NaN : Number(str(f, k)));
const opt = (f: FormData, k: string) => str(f, k) || null;
const optNum = (f: FormData, k: string) => (str(f, k) === "" ? null : Number(str(f, k)));
const lines = (f: FormData, k: string) =>
  str(f, k)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
const idx = (f: FormData) => Number(str(f, "index"));

function done(path: string, result: SaveResult, saved = "1"): never {
  const q = result.ok
    ? `saved=${encodeURIComponent(saved)}`
    : `error=${encodeURIComponent(result.errors.join("\n"))}`;
  redirect(`${path}${path.includes("?") ? "&" : "?"}${q}`);
}

/**
 * Apply a change and go back to `path`. A function path is read after the
 * change, for pages named after what the change may rename (a broadcast's key).
 */
function edit(path: string | ((ok: boolean) => string), change: (doc: ConfigDoc) => void | string, saved?: string): Promise<never> {
  return requireUser().then(() => {
    const result = updateConfig(change);
    return done(typeof path === "string" ? path : path(result.ok), result, saved);
  });
}

/** Move item i of a list one step up or down (no-op at the ends). */
function move<T>(list: T[], i: number, dir: string) {
  const j = i + (dir === "up" ? -1 : 1);
  if (i < 0 || j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
}

const findChannel = (doc: ConfigDoc, number: string) => doc.channels.find((c) => c.number === number);

/** Rename or remove a live key everywhere a channel carries it. */
function retargetLiveKey(doc: ConfigDoc, from: string, to: string | null) {
  for (const c of doc.channels) {
    c.liveKeys = c.liveKeys.flatMap((k) => (k !== from ? [k] : to ? [to] : []));
  }
}

const slug = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toUpperCase();

/** LIVE_<base>, then LIVE_<base>_2, _3… until no other feed uses it. */
function generateLiveKey(doc: ConfigDoc, base: string, except?: string): string {
  const used = new Set(allFeeds(doc).map((f) => f.liveKey).filter((k) => k !== except));
  const root = `LIVE_${slug(base) || "FEED"}`;
  let key = root;
  for (let n = 2; used.has(key); n++) key = `${root}_${n}`;
  return key;
}

/** `keyBase` names the owner (region key, or event) when the live key is left empty. */
function feedFields(f: FormData, doc: ConfigDoc, keyBase: string): FeedConfig {
  const suffix = raw(f, "suffix");
  const original = str(f, "original") || undefined;
  return {
    liveKey: str(f, "liveKey") || original || generateLiveKey(doc, slug(suffix) || keyBase, original),
    suffix,
    channels: lines(f, "channels"),
    twitch: opt(f, "twitch"),
    language: str(f, "language") || "en",
    relaySearch: opt(f, "relaySearch"),
    dispatcharrUuid: opt(f, "dispatcharrUuid"),
    // written by "Write remote stream", not edited by hand
    remoteStreamYaml: allFeeds(doc).find((x) => x.liveKey === original)?.remoteStreamYaml ?? null,
  };
}

/** Add (original = "") or replace a feed in a list, keeping channel references in step. */
function upsertFeed(doc: ConfigDoc, list: FeedConfig[], original: string, next: FeedConfig): string | void {
  if (!original) {
    list.push(next);
    return;
  }
  const i = list.findIndex((x) => x.liveKey === original);
  if (i < 0) return `Feed ${original} no longer exists`;
  list[i] = next;
  if (next.liveKey !== original) retargetLiveKey(doc, original, next.liveKey);
}

// ---- settings -----------------------------------------------------------------

export async function saveSettings(f: FormData) {
  await edit("/settings", (doc) => {
    doc.settings = {
      ...doc.settings,
      vlrApiUrl: str(f, "vlrApiUrl"),
      ersatztvUrl: str(f, "ersatztvUrl"),
      dispatcharrUrl: str(f, "dispatcharrUrl"),
      remoteStreamsDir: str(f, "remoteStreamsDir"),
      videosDir: str(f, "videosDir"),
      timezone: str(f, "timezone"),
    };
  });
}

export async function saveFiller(f: FormData) {
  await edit("/settings", (doc) => {
    doc.settings.fillerQuery = str(f, "fillerQuery");
    doc.settings.adsStreamUrl = str(f, "adsStreamUrl");
    doc.settings.alignMinutes = num(f, "alignMinutes");
  });
}

export async function saveTiming(f: FormData) {
  await edit("/settings", (doc) => {
    const bo: Record<string, number> = {};
    for (const line of lines(f, "boMinutes")) {
      const m = line.match(/^bo\s*(\d+)\s*[:=]\s*(\d+)$/i);
      if (!m) return `Best-of lengths: "${line}" should look like "Bo3 = 150"`;
      bo[m[1]] = Number(m[2]);
    }
    doc.timing = {
      preshowMinutes: num(f, "preshowMinutes"),
      boMinutes: bo,
      overrunBufferMinutes: num(f, "overrunBufferMinutes"),
      recapMinutes: num(f, "recapMinutes"),
    };
  });
}

export async function saveLiveWatch(f: FormData) {
  await edit("/ersatztv", (doc) => {
    doc.liveWatch = { offlineChecks: num(f, "offlineChecks"), minLiveMinutes: num(f, "minLiveMinutes") };
  });
}

// ---- event discovery ---------------------------------------------------------------

// ---- classification rules (/events/rules) ----------------------------------------------

export async function saveClassification(f: FormData) {
  await edit("/events/rules", (doc) => {
    doc.classification.include = str(f, "include");
    doc.classification.minLiveTier = num(f, "minLiveTier");
  });
}

export async function saveTierRule(f: FormData) {
  const index = str(f, "index");
  await edit("/events/rules", (doc) => {
    const rule = { pattern: str(f, "pattern"), tier: num(f, "tier") };
    if (index === "") doc.classification.tierRules.push(rule);
    else doc.classification.tierRules[Number(index)] = rule;
  });
}

export async function deleteTierRule(f: FormData) {
  await edit("/events/rules", (doc) => {
    doc.classification.tierRules.splice(idx(f), 1);
  }, "Rule deleted.");
}

export async function moveTierRule(f: FormData) {
  await edit("/events/rules", (doc) => move(doc.classification.tierRules, idx(f), str(f, "dir")));
}

// ---- regions and their broadcasts (/broadcasts) --------------------------------------

export async function saveRegion(f: FormData) {
  const original = str(f, "original");
  const before = original ? `/broadcasts/regions/${original}` : "/broadcasts";
  let after = before;
  await edit((ok) => (ok ? after : before), (doc) => {
    const fields = { key: str(f, "key"), name: str(f, "name"), rank: num(f, "rank"), pattern: str(f, "pattern") };
    after = `/broadcasts/regions/${encodeURIComponent(fields.key)}`;
    if (!original) {
      doc.regions.push({ ...fields, broadcasts: [], subregions: [] });
      return;
    }
    const r = doc.regions.find((x) => x.key === original);
    if (!r) return `Region ${original} no longer exists`;
    Object.assign(r, fields);
    if (fields.key !== original)
      for (const o of doc.eventOverrides) if (o.region === original) o.region = fields.key;
  });
}

export async function deleteRegion(f: FormData) {
  const key = str(f, "original");
  await edit("/broadcasts", (doc) => {
    const r = doc.regions.find((x) => x.key === key);
    if (!r) return `Region ${key} no longer exists`;
    if (doc.eventOverrides.some((o) => o.region === key))
      return `Region ${key} is forced on an event override; change that override first`;
    for (const b of [...r.broadcasts, ...r.subregions.flatMap((s) => s.broadcasts)]) retargetLiveKey(doc, b.liveKey, null);
    doc.regions = doc.regions.filter((x) => x !== r);
  }, `Region ${key} deleted.`);
}

export async function moveRegion(f: FormData) {
  await edit("/broadcasts", (doc) => move(doc.regions, doc.regions.findIndex((r) => r.key === str(f, "original")), str(f, "dir")));
}

// sub-regions (/broadcasts/regions/[key])

export async function saveSubregion(f: FormData) {
  const region = str(f, "region");
  const original = str(f, "original");
  await edit(`/broadcasts/regions/${region}`, (doc) => {
    const r = doc.regions.find((x) => x.key === region);
    if (!r) return `Region ${region} no longer exists`;
    const fields = {
      key: str(f, "key"),
      name: str(f, "name"),
      pattern: str(f, "pattern"),
      useRegionBroadcasts: f.get("useRegionBroadcasts") === "on",
    };
    if (!original) {
      r.subregions.push({ ...fields, broadcasts: [] });
      return;
    }
    const s = r.subregions.find((x) => x.key === original);
    if (!s) return `Sub-region ${original} no longer exists`;
    Object.assign(s, fields);
  }, original ? "1" : "Sub-region added. Its events no longer use the region's broadcasts unless you tick that option.");
}

export async function deleteSubregion(f: FormData) {
  const region = str(f, "region");
  const key = str(f, "original");
  await edit(`/broadcasts/regions/${region}`, (doc) => {
    const r = doc.regions.find((x) => x.key === region);
    const s = r?.subregions.find((x) => x.key === key);
    if (!r || !s) return `Sub-region ${key} no longer exists`;
    for (const b of s.broadcasts) retargetLiveKey(doc, b.liveKey, null);
    r.subregions = r.subregions.filter((x) => x !== s);
  }, "Sub-region deleted: its events are region-wide again.");
}

export async function moveSubregion(f: FormData) {
  const region = str(f, "region");
  await edit(`/broadcasts/regions/${region}`, (doc) => {
    const r = doc.regions.find((x) => x.key === region);
    if (r) move(r.subregions, r.subregions.findIndex((s) => s.key === str(f, "original")), str(f, "dir"));
  });
}

/** The broadcast list a form targets: a region's (region-wide events) or one of its sub-regions'. */
function broadcastsOf(doc: ConfigDoc, f: FormData): { list: FeedConfig[]; keyBase: string } | string {
  const region = str(f, "region");
  const sub = str(f, "subregion");
  const r = doc.regions.find((x) => x.key === region);
  if (!r) return `Region ${region} no longer exists`;
  if (!sub) return { list: r.broadcasts, keyBase: r.key };
  const s = r.subregions.find((x) => x.key === sub);
  if (!s) return `Sub-region ${sub} no longer exists`;
  return { list: s.broadcasts, keyBase: s.key };
}

export async function saveBroadcast(f: FormData) {
  const region = str(f, "region");
  const original = str(f, "original");
  const before = original ? `/broadcasts/${original}` : `/broadcasts/regions/${region}`;
  let after = before;
  await edit((ok) => (ok ? after : before), (doc) => {
    const target = broadcastsOf(doc, f);
    if (typeof target === "string") return target;
    const next = feedFields(f, doc, target.keyBase);
    const err = upsertFeed(doc, target.list, original, next);
    if (!err) after = `/broadcasts/${next.liveKey}`;
    return err;
  }, original ? "1" : "Broadcast added. Set up its relay below, then tick it on the channels that should carry it.");
}

export async function deleteBroadcast(f: FormData) {
  const region = str(f, "region");
  const key = str(f, "original");
  await edit(`/broadcasts/regions/${region}`, (doc) => {
    const target = broadcastsOf(doc, f);
    if (typeof target === "string") return target;
    const i = target.list.findIndex((b) => b.liveKey === key);
    if (i >= 0) target.list.splice(i, 1);
    retargetLiveKey(doc, key, null);
  }, "Broadcast deleted (and removed from the channels that carried it).");
}

export async function moveBroadcast(f: FormData) {
  const region = str(f, "region");
  await edit(`/broadcasts/regions/${region}`, (doc) => {
    const target = broadcastsOf(doc, f);
    if (typeof target !== "string")
      move(target.list, target.list.findIndex((b) => b.liveKey === str(f, "original")), str(f, "dir"));
  });
}

// ---- per-event overrides (/events/[id]) -----------------------------------------

function override(doc: ConfigDoc, id: number): EventOverride {
  let o = doc.eventOverrides.find((x) => x.vlrEventId === id);
  if (!o) {
    o = { vlrEventId: id, ignore: false, title: null, tier: null, region: null, extraFeeds: [] };
    doc.eventOverrides.push(o);
  }
  return o;
}

/** Overrides that no longer change anything are dropped. */
function prune(doc: ConfigDoc) {
  doc.eventOverrides = doc.eventOverrides.filter(
    (o) => o.ignore || o.title || o.tier !== null || o.region || o.extraFeeds.length > 0,
  );
}

export async function saveOverride(f: FormData) {
  const id = num(f, "event");
  await edit(`/events/${id}`, (doc) => {
    const o = override(doc, id);
    o.ignore = f.get("ignore") === "on";
    o.title = opt(f, "title");
    o.tier = optNum(f, "tier");
    o.region = opt(f, "region");
    prune(doc);
  });
}

export async function clearOverride(f: FormData) {
  const id = num(f, "event");
  await edit(`/events/${id}`, (doc) => {
    const o = doc.eventOverrides.find((x) => x.vlrEventId === id);
    if (!o) return;
    for (const feed of o.extraFeeds) retargetLiveKey(doc, feed.liveKey, null);
    doc.eventOverrides = doc.eventOverrides.filter((x) => x !== o);
  }, "Back to automatic: override removed.");
}

export async function saveExtraFeed(f: FormData) {
  const id = num(f, "event");
  const original = str(f, "original");
  const before = original ? `/broadcasts/${original}` : `/events/${id}`;
  let after = before;
  await edit((ok) => (ok ? after : before), (doc) => {
    const o = override(doc, id);
    const next = feedFields(f, doc, `EVENT_${id}`);
    const err = upsertFeed(doc, o.extraFeeds, original, next);
    if (!err) after = `/broadcasts/${next.liveKey}`;
    return err;
  }, original ? "1" : "Extra feed added. Set up its relay below, then tick it on the channels that should carry it.");
}

/**
 * "Write remote stream" on a feed's relay section: check the Dispatcharr relay,
 * write its ErsatzTV remote-stream YAML into the Remote Streams folder (mounted
 * into TESN Control), then record the UUID, file and relay search on the feed.
 * The file is named after the relay search's title, so the search finds it.
 */
export async function writeRemoteStream(f: FormData) {
  const { page, fail, doc, key, feed, uuid } = await relayForm(f);
  const { remoteStreamsDir } = doc.settings;
  if (!remoteStreamsDir) return fail("Set the Remote streams folder under Settings first");
  const search = feed.relaySearch ?? opt(f, "relaySearch");
  const title = searchedTitle(search);
  if (!search || !title) return fail('The relay search needs a title:"…" part: the file is named after it');
  if (!isSafeTitle(title)) return fail(`"${title}" can't be a file name: use letters, digits and spaces`);

  const dir = path.resolve(/*turbopackIgnore: true*/ remoteStreamsDir);
  const file = path.join(/*turbopackIgnore: true*/ dir, `${title}.yml`);
  if (path.dirname(file) !== dir) return fail(`"${title}" can't be a file name`);
  const isDir = await fs.stat(/*turbopackIgnore: true*/ dir).then((s) => s.isDirectory(), () => false);
  if (!isDir) return fail(`${dir} isn't a folder TESN Control can see: mount ErsatzTV's Remote Streams folder into the container (see docker-compose.yaml) and set its path under Settings`);

  // the probe asks Dispatcharr itself; the file may point at TESN Control's relay (ads until live)
  const url = relayUrl(doc.settings, uuid);
  const content = remoteStreamYaml(remoteStreamUrl(doc.settings, uuid, key, await appBaseUrl(), getServiceToken()));
  const owner = allFeeds(doc).find((x) => x.liveKey !== key && x.remoteStreamYaml && path.resolve(/*turbopackIgnore: true*/ x.remoteStreamYaml) === file);
  if (owner) return fail(`${file} belongs to ${owner.liveKey}: give this feed a different title in its relay search`);
  const existing = await fs.readFile(/*turbopackIgnore: true*/ file, "utf8").catch(() => null);
  if (existing !== null && existing !== content && path.resolve(/*turbopackIgnore: true*/ feed.remoteStreamYaml ?? "") !== file)
    return fail(`${file} already exists with other content and isn't this feed's: remove or rename it first`);

  const probe = await probeRelay(url);
  if (!probe.ok && str(f, "force") !== "on")
    return fail(`Nothing written: the relay didn't answer (${probe.detail}). ${probe.hint} Tick “Write even if the relay doesn't answer” to set it up ahead of time.`);
  try {
    await fs.writeFile(/*turbopackIgnore: true*/ file, content, "utf8");
  } catch (e) {
    return fail(`Couldn't write ${file}: ${(e as Error).message} (the app runs as PUID:PGID, 1000:1000 by default: it needs write access to that folder)`);
  }
  // Renamed (new title): the old file of this feed would stay in the library.
  let removed = "";
  const old = feed.remoteStreamYaml ? path.resolve(/*turbopackIgnore: true*/ feed.remoteStreamYaml) : null;
  if (old && old !== file && path.dirname(old) === dir && old.endsWith(".yml")) {
    removed = await fs.unlink(/*turbopackIgnore: true*/ old).then(() => ` Removed the old ${path.basename(old)}.`, () => "");
  }

  const result = updateConfig((d) => {
    const x = allFeeds(d).find((y) => y.liveKey === key);
    if (!x) return `No feed ${key} any more`;
    x.dispatcharrUuid = uuid;
    x.remoteStreamYaml = file;
    x.relaySearch = search;
  });
  const next = probe.ok
    ? "Now scan the Remote Streams library in ErsatzTV, then reset the playouts of the channels that carry it."
    : "The relay didn't answer yet: write it again once it does, before scanning (ErsatzTV probes it on scan).";
  return done(page, result, `Wrote ${file}. Relay check: ${probe.detail}.${removed} ${next}`);
}

/** "Check relay": only probe it (nothing written), and keep the UUID on the feed. */
export async function checkRelay(f: FormData) {
  const { page, fail, key, uuid, url } = await relayForm(f);
  const probe = await probeRelay(url);
  if (!probe.ok) return fail(`The relay didn't answer (${probe.detail}). ${probe.hint}`);
  const result = updateConfig((d) => {
    const x = allFeeds(d).find((y) => y.liveKey === key);
    if (!x) return `No feed ${key} any more`;
    x.dispatcharrUuid = uuid;
  });
  return done(page, result, `The relay answers (${probe.detail}): ${url}. UUID saved; you can write the remote stream.`);
}

/** What both relay buttons need: signed in, the feed, a valid UUID, Dispatcharr set. */
async function relayForm(f: FormData) {
  await requireUser();
  const back = str(f, "back");
  const page = /^\/(broadcasts\/[A-Z][A-Z0-9_]*|broadcasts|events\/\d+)$/.test(back) ? back : "/broadcasts";
  const fail = (message: string) => done(page, { ok: false, errors: [message] });

  const doc = loadConfig();
  const key = str(f, "liveKey");
  const feed = allFeeds(doc).find((x) => x.liveKey === key);
  if (!feed) return fail(`No feed ${key} any more`);
  if (!doc.settings.dispatcharrUrl) return fail("Set the Dispatcharr URL under Settings first");
  const uuid = opt(f, "dispatcharrUuid");
  if (!uuid || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid))
    return fail("Paste the Dispatcharr channel UUID (like 1b2c3d4e-…-…): it is in the channel's stream URL");
  return { page, fail, doc, key, feed, uuid, url: relayUrl(doc.settings, uuid) };
}

/** Open the relay and stop at the response headers (a live TS stream never ends). */
async function probeRelay(url: string): Promise<{ ok: boolean; detail: string; hint: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    const hint =
      r.status === 404
        ? "Dispatcharr doesn't know this UUID: check it against the channel's stream URL."
        : "The channel exists but isn't streaming: is the Twitch/YouTube stream live, with the Streamlink profile?";
    return { ok: r.ok, detail: `HTTP ${r.status}`, hint: r.ok ? "" : hint };
  } catch (e) {
    const detail = ctrl.signal.aborted ? "no answer in 10 s" : `failed (${(e as Error).message})`;
    return { ok: false, detail, hint: "Is the Dispatcharr URL under Settings right, and reachable from TESN Control?" };
  } finally {
    clearTimeout(timer);
    ctrl.abort();
  }
}

export async function deleteExtraFeed(f: FormData) {
  const id = num(f, "event");
  const key = str(f, "original");
  await edit(`/events/${id}`, (doc) => {
    const o = doc.eventOverrides.find((x) => x.vlrEventId === id);
    if (!o) return;
    o.extraFeeds = o.extraFeeds.filter((x) => x.liveKey !== key);
    retargetLiveKey(doc, key, null);
    prune(doc);
  }, "Extra feed deleted.");
}

// ---- channels -----------------------------------------------------------------

export async function addChannel(f: FormData) {
  await requireUser();
  const number = str(f, "number");
  const result = updateConfig((doc) => {
    doc.channels.push({
      number,
      name: str(f, "name"),
      role: str(f, "role") as ChannelConfig["role"],
      liveKeys: [],
      pools: [],
      dayparts: [],
      anchoredShows: [],
    });
  });
  done(result.ok ? channelPage(number, "schedule") : "/channels", result, "Channel added. Set up its day grid: shared pools are added as you pick them.");
}

export async function updateChannel(f: FormData) {
  await requireUser();
  const original = str(f, "original");
  const number = str(f, "number");
  const result = updateConfig((doc) => {
    const c = findChannel(doc, original);
    if (!c) return `Channel ${original} no longer exists`;
    c.number = number;
    c.name = str(f, "name");
    c.role = str(f, "role") as ChannelConfig["role"];
    c.liveKeys = f.getAll("liveKeys").map(String);
  });
  done(channelPage(result.ok ? number : original, str(f, "tab") === "settings" ? "settings" : "live"), result);
}

export async function deleteChannel(f: FormData) {
  await requireUser();
  const number = str(f, "original");
  const result = updateConfig((doc) => {
    doc.channels = doc.channels.filter((c) => c.number !== number);
  });
  done(result.ok ? "/channels" : channelPage(number, "settings"), result, `Channel ${number} deleted.`);
}

/** A channel's page, on one of its tabs (src/app/(app)/sections.ts). */
const channelPage = (number: string, tab: "live" | "schedule" | "pools" | "settings" = "live") =>
  tab === "live" ? `/channels/${number}` : `/channels/${number}/${tab}`;

function onChannel(
  f: FormData,
  tab: "schedule" | "pools",
  change: (c: ChannelConfig, doc: ConfigDoc) => void | string,
  saved?: string,
) {
  const number = str(f, "channel");
  return edit(channelPage(number, tab), (doc) => {
    const c = findChannel(doc, number);
    if (!c) return `Channel ${number} no longer exists`;
    return change(c, doc);
  }, saved);
}

// ---- pools ------------------------------------------------------------------------
// Shared pools live in doc.pools (Pools page); a channel lists them by key, or
// has its own pool. Order in a channel's list is ErsatzTV's declaration order:
// new entries go at the end, and swaps keep their place.

const poolFields = (f: FormData): PoolConfig => ({
  key: str(f, "key"),
  kind: str(f, "kind") as PoolConfig["kind"],
  query: str(f, "query"),
  order: str(f, "order") as PoolConfig["order"],
  note: str(f, "note"),
});

/** A pool key renamed in what a channel airs (its dayparts and anchored shows). */
function renameInChannel(c: ChannelConfig, from: string, to: string) {
  for (const d of c.dayparts) {
    if (d.pool === from) d.pool = to;
    if (d.fallback === from) d.fallback = to;
  }
  for (const a of c.anchoredShows) if (a.pool === from) a.pool = to;
}

/** A pool key renamed in every show (rundown, fallbacks, bumper). */
function renameInShows(doc: ConfigDoc, from: string, to: string) {
  for (const s of doc.shows) {
    for (const seg of s.rundown) {
      if (seg.pool === from) seg.pool = to;
      if (seg.fallback === from) seg.fallback = to;
    }
    if (s.bumperPool === from) s.bumperPool = to;
  }
}

/** What stops a pool key from going away: where it airs. */
function poolInUse(doc: ConfigDoc, key: string, channels: ChannelConfig[]): string | null {
  const uses = [
    ...channels.flatMap((c) => channelUsage(doc, c, key).map((u) => `${c.number} ${u}`)),
    ...showsUsing(doc, key).map((s) => `show ${s.title}`),
  ];
  return uses.length ? `${key} is still used by ${uses.join(", ")}: change those first` : null;
}

export async function saveSharedPool(f: FormData) {
  const original = str(f, "original");
  const pool = poolFields(f);
  await edit("/library/pools", (doc) => {
    if (!original) {
      if (doc.pools.some((p) => p.key === pool.key)) return `There's already a shared pool ${pool.key}`;
      doc.pools.push(pool);
      return;
    }
    const i = doc.pools.findIndex((p) => p.key === original);
    if (i < 0) return `Shared pool ${original} no longer exists`;
    doc.pools[i] = pool;
    if (pool.key === original) return;
    const own = doc.channels.filter((c) => c.pools.some((p) => !isShared(p) && (p.key === original || p.key === pool.key)));
    if (own.length)
      return `Channel ${own.map((c) => c.number).join(", ")} has its own pool named ${original} or ${pool.key}: rename that one first`;
    for (const c of doc.channels) {
      const j = c.pools.indexOf(original);
      if (j < 0) continue;
      c.pools[j] = pool.key;
      renameInChannel(c, original, pool.key);
    }
    renameInShows(doc, original, pool.key);
  }, original ? `Pool ${pool.key} saved.` : `Pool ${pool.key} added. Pick it in a channel's day grid or a show.`);
}

export async function deleteSharedPool(f: FormData) {
  const key = str(f, "original");
  await edit("/library/pools", (doc) => {
    const listing = doc.channels.filter((c) => c.pools.includes(key));
    const busy = poolInUse(doc, key, listing);
    if (busy) return busy;
    for (const c of listing) c.pools = c.pools.filter((p) => p !== key);
    doc.pools = doc.pools.filter((p) => p.key !== key);
  }, `Pool ${key} deleted.`);
}

/** A channel's own pool: add or edit (Channels page). */
export async function savePool(f: FormData) {
  const original = str(f, "original");
  const pool = poolFields(f);
  await onChannel(f, "pools", (c) => {
    if (!original) {
      if (c.pools.some((p) => poolKeyOf(p) === pool.key))
        return `Channel ${c.number} already has a pool ${pool.key}`;
      c.pools.push(pool);
      return;
    }
    const i = c.pools.findIndex((p) => !isShared(p) && p.key === original);
    if (i < 0) return `Pool ${original} no longer exists`;
    c.pools[i] = pool;
    if (pool.key !== original) renameInChannel(c, original, pool.key);
  });
}

/** Take a pool (shared or own) off a channel. */
export async function deletePool(f: FormData) {
  const key = str(f, "original");
  await onChannel(f, "pools", (c, doc) => {
    const busy = poolInUse(doc, key, [c]);
    if (busy) return busy;
    c.pools = c.pools.filter((p) => poolKeyOf(p) !== key);
  }, `Pool ${key} removed from the channel.`);
}

export async function addSharedPoolToChannel(f: FormData) {
  const key = str(f, "key");
  await onChannel(f, "pools", (c, doc) => {
    if (!doc.pools.some((p) => p.key === key)) return `Shared pool ${key} no longer exists`;
    if (c.pools.some((p) => poolKeyOf(p) === key)) return `Channel ${c.number} already has a pool ${key}`;
    c.pools.push(key);
  }, `Pool ${key} added to the channel.`);
}

/** A shared pool becomes this channel's own copy, to change for this channel only. Keeps its place. */
export async function customisePool(f: FormData) {
  const key = str(f, "key");
  await onChannel(f, "pools", (c, doc) => {
    const shared = doc.pools.find((p) => p.key === key);
    const i = c.pools.indexOf(key);
    if (!shared || i < 0) return `Channel ${c.number} doesn't use shared pool ${key}`;
    c.pools[i] = { ...shared };
  }, `This channel now has its own copy of ${key}: edit it below.`);
}

/** The channel's own pool gives way to the shared pool of the same key. Keeps its place. */
export async function useSharedPool(f: FormData) {
  const key = str(f, "key");
  await onChannel(f, "pools", (c, doc) => {
    const i = c.pools.findIndex((p) => !isShared(p) && p.key === key);
    if (i < 0 || !doc.pools.some((p) => p.key === key)) return `No shared pool ${key} to switch to`;
    c.pools[i] = key;
  }, `Channel uses the shared ${key} again.`);
}

/** The channel's own pool becomes shared; other channels with the very same pool list it by key too. */
export async function sharePool(f: FormData) {
  const key = str(f, "key");
  await onChannel(f, "pools", (c, doc) => {
    const own = c.pools.find((p): p is PoolConfig => !isShared(p) && p.key === key);
    if (!own) return `Channel ${c.number} has no own pool ${key}`;
    if (doc.pools.some((p) => p.key === key)) return `There's already a shared pool ${key}`;
    doc.pools.push({ ...own });
    for (const ch of doc.channels)
      ch.pools = ch.pools.map((p) =>
        !isShared(p) && p.key === key && p.kind === own.kind && p.query === own.query && p.order === own.order ? key : p,
      );
  }, `${key} is now a shared pool.`);
}

// dayparts (kept sorted by start hour)
export async function saveDaypart(f: FormData) {
  const index = str(f, "index");
  await onChannel(f, "schedule", (c) => {
    const d = {
      start: num(f, "start"),
      end: num(f, "end"),
      label: str(f, "label"),
      pool: str(f, "pool"),
      fallback: str(f, "fallback"),
    };
    if (index === "") c.dayparts.push(d);
    else c.dayparts[Number(index)] = d;
    c.dayparts.sort((a, b) => a.start - b.start);
  });
}

export async function deleteDaypart(f: FormData) {
  await onChannel(f, "schedule", (c) => {
    c.dayparts.splice(idx(f), 1);
  }, "Daypart deleted.");
}

// anchored shows
export async function saveAnchoredShow(f: FormData) {
  const index = str(f, "index");
  await onChannel(f, "schedule", (c) => {
    const days = WEEKDAYS.filter((d) => f.getAll("days").includes(d));
    const a = { pool: str(f, "pool"), time: str(f, "time"), slidesAfterLive: f.get("slidesAfterLive") === "on", days };
    if (index === "") c.anchoredShows.push(a);
    else c.anchoredShows[Number(index)] = a;
  });
}

export async function deleteAnchoredShow(f: FormData) {
  await onChannel(f, "schedule", (c) => {
    c.anchoredShows.splice(idx(f), 1);
  }, "Anchored show deleted.");
}

// ---- shows ----------------------------------------------------------------------

const oneOf = <T extends string>(v: string, options: readonly T[], fallback: T): T => (options.includes(v as T) ? (v as T) : fallback);

export async function saveShow(f: FormData) {
  const original = str(f, "original");
  await edit("/library/shows", (doc) => {
    const rundown = parseRundown(str(f, "rundown"));
    if (typeof rundown === "string") return rundown;
    const show: ShowConfig = {
      key: str(f, "key").toUpperCase(),
      title: str(f, "title"),
      description: str(f, "description"),
      categories: str(f, "categories")
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean),
      minutes: num(f, "minutes"),
      rundown,
      breaks: {
        between: oneOf(str(f, "between"), SHOW_BREAKS_BETWEEN, "none"),
        minSeconds: num(f, "minSeconds"),
        maxSeconds: num(f, "maxSeconds"),
      },
      ending: oneOf(str(f, "ending"), SHOW_ENDINGS, "ads"),
      bumperPool: opt(f, "bumperPool"),
      when: oneOf(str(f, "when"), SHOW_CONDITIONS, "always"),
      otherwise: opt(f, "otherwise"),
      graphics: opt(f, "graphics"),
    };
    if (!original) {
      doc.shows.push(show);
      return;
    }
    const i = doc.shows.findIndex((s) => s.key === original);
    if (i < 0) return `Show ${original} no longer exists`;
    doc.shows[i] = show;
    // renamed: follow it everywhere it is placed
    if (show.key !== original) {
      const ren = (k: string) => (k === original ? show.key : k);
      for (const c of doc.channels) {
        c.dayparts = c.dayparts.map((d) => ({ ...d, pool: ren(d.pool) }));
        c.anchoredShows = c.anchoredShows.map((a) => ({ ...a, pool: ren(a.pool) }));
      }
      doc.shows = doc.shows.map((s) => ({ ...s, otherwise: s.otherwise && ren(s.otherwise) }));
      const ls = doc.liveShows;
      doc.liveShows = { ...ls, pregame: ls.pregame && ren(ls.pregame), recap: ls.recap && ren(ls.recap), postgame: ren(ls.postgame) };
    }
  });
}

export async function deleteShow(f: FormData) {
  const key = str(f, "original");
  await edit("/library/shows", (doc) => {
    const uses = [
      ...doc.channels.flatMap((c) => [
        ...c.dayparts.filter((d) => d.pool === key).map((d) => `channel ${c.number}'s ${d.label} daypart`),
        ...c.anchoredShows.filter((a) => a.pool === key).map((a) => `channel ${c.number}'s ${a.time} anchored show`),
      ]),
      ...doc.shows.filter((s) => s.otherwise === key).map((s) => `show ${s.key} (otherwise)`),
      ...(["pregame", "recap", "postgame"] as const).filter((k) => doc.liveShows[k] === key).map((k) => `the ${k} slot`),
    ];
    if (uses.length) return `Show ${key} is still used by ${uses.join(", ")}: change those first`;
    doc.shows = doc.shows.filter((s) => s.key !== key);
  }, `Show ${key} deleted.`);
}

export async function saveLiveShows(f: FormData) {
  await edit("/library/shows", (doc) => {
    doc.liveShows = {
      pregame: opt(f, "pregame"),
      pregameMinutes: num(f, "pregameMinutes"),
      recap: opt(f, "recap"),
      postgame: str(f, "postgame"),
    };
  }, "Live-block shows saved.");
}

// ---- graphics -----------------------------------------------------------------

function jsonObject(f: FormData, k: string, label: string): Record<string, unknown> | string {
  const text = str(f, k) || "{}";
  try {
    const v = JSON.parse(text);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch {}
  return `${label} must be a JSON object, e.g. {"label": "TODAY'S RESULTS"}`;
}

export async function saveGraphics(f: FormData) {
  const original = str(f, "original");
  await edit("/library/graphics", (doc) => {
    const variables = jsonObject(f, "variables", "Variables");
    const options = jsonObject(f, "options", "Options");
    if (typeof variables === "string") return variables;
    if (typeof options === "string") return options;
    const preset = {
      name: str(f, "name"),
      when: str(f, "when") as ConfigDoc["graphics"][number]["when"],
      elements: lines(f, "elements"),
      variables: variables as Record<string, string>,
      options: options as Record<string, string | number | boolean>,
    };
    if (!original) {
      doc.graphics.push(preset);
      return;
    }
    const i = doc.graphics.findIndex((g) => g.name === original);
    if (i < 0) return `Preset "${original}" no longer exists`;
    doc.graphics[i] = preset;
  });
}

export async function deleteGraphics(f: FormData) {
  const name = str(f, "original");
  await edit("/library/graphics", (doc) => {
    doc.graphics = doc.graphics.filter((g) => g.name !== name);
  }, `Preset "${name}" deleted.`);
}

// ---- import -------------------------------------------------------------------

export async function importConfig(f: FormData) {
  await requireUser();
  if (f.get("confirm") !== "on")
    done("/settings/import", { ok: false, errors: ["Tick the box to confirm: import replaces the whole config."] });
  const file = f.get("file");
  let text = str(f, "text");
  if (file instanceof File && file.size > 0) text = await file.text();
  if (!text) done("/settings/import", { ok: false, errors: ["Choose a file or paste the YAML."] });
  let parsed: unknown;
  try {
    parsed = parseConfigText(text);
  } catch (err) {
    done("/settings/import", { ok: false, errors: [err instanceof Error ? err.message : String(err)] });
  }
  const result = saveConfig(parsed);
  done("/settings/import", result, result.ok
    ? `Imported: ${result.doc.regions.length} region(s), ${result.doc.eventOverrides.length} event override(s), ${result.doc.channels.length} channel(s), ${result.doc.graphics.length} graphics preset(s).`
    : "1");
}
