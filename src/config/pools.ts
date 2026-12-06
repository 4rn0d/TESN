import { isShared, poolKeyOf } from "./pool-refs";
import { IMPLICIT_POOLS, showPools, type ChannelConfig, type ConfigDoc } from "./schema";

export { isShared, poolKeyOf, resolveChannel, resolvePools, type ChannelPool } from "./pool-refs";

type Doc = Pick<ConfigDoc, "pools" | "channels" | "shows" | "liveShows">;

/**
 * The pools a channel must declare for what it airs (the same rules as the
 * config validation): its dayparts' pools and fallbacks, its anchored pools,
 * and the pools of the shows those place, plus the pre-game show's on a live channel.
 */
export function neededPools(doc: Doc, ch: ChannelConfig): string[] {
  const shows = new Map(doc.shows.map((s) => [s.key, s]));
  const out = new Set<string>();
  const air = (key: string) => {
    const s = shows.get(key);
    if (s) for (const p of showPools(s, doc.shows)) out.add(p);
    else out.add(key);
  };
  for (const d of ch.dayparts) {
    air(d.pool);
    out.add(d.fallback);
  }
  for (const a of ch.anchoredShows) air(a.pool);
  if (ch.liveKeys.length && doc.liveShows.pregame) air(doc.liveShows.pregame);
  for (const k of IMPLICIT_POOLS) out.delete(k);
  return [...out];
}

/**
 * Channels pick up the shared pools they need: picking a shared pool for a
 * daypart, or placing a show, adds it to the channel's list (at the end, so the
 * pools already there keep their shuffle seeds). Returns what it added.
 */
export function ensureChannelPools(doc: Doc): string[] {
  const library = new Set(doc.pools.map((p) => p.key));
  const added: string[] = [];
  for (const c of doc.channels) {
    const have = new Set(c.pools.map(poolKeyOf));
    for (const k of neededPools(doc, c))
      if (!have.has(k) && library.has(k)) {
        c.pools.push(k);
        have.add(k);
        added.push(`${k} → ${c.number}`);
      }
  }
  return added;
}

/** What uses a pool key on one channel: its dayparts and anchored shows, directly or through a show. */
export function channelUsage(doc: Doc, ch: ChannelConfig, key: string): string[] {
  const shows = new Map(doc.shows.map((s) => [s.key, s]));
  const via = (k: string) => {
    const s = shows.get(k);
    return s ? showPools(s, doc.shows).includes(key) : false;
  };
  return [
    ...ch.dayparts.flatMap((d) =>
      d.pool === key || d.fallback === key
        ? [`${d.label}${d.fallback === key && d.pool !== key ? " (fallback)" : ""}`]
        : via(d.pool)
          ? [`${d.label} (${shows.get(d.pool)!.title})`]
          : [],
    ),
    ...ch.anchoredShows.flatMap((a) =>
      a.pool === key ? [`${a.time} anchored`] : via(a.pool) ? [`${a.time} ${shows.get(a.pool)!.title}`] : [],
    ),
    ...(ch.liveKeys.length && doc.liveShows.pregame && via(doc.liveShows.pregame) ? ["pre-game"] : []),
  ];
}

/** Shows whose rundown, fallbacks or bumper name the key (they draw from the airing channel's pool of that name). */
export const showsUsing = (doc: Doc, key: string) => doc.shows.filter((s) => showPools(s, [s]).includes(key));

/** Each channel that lists the key, with how it lists it and what uses it there. */
export function poolChannels(doc: Doc, key: string) {
  return doc.channels.flatMap((c) => {
    const entry = c.pools.find((p) => poolKeyOf(p) === key);
    return entry === undefined ? [] : [{ channel: c, shared: isShared(entry), usage: channelUsage(doc, c, key) }];
  });
}

/** Library names already used in queries: suggestions for the query builder. */
export function knownLibraries(doc: Doc): string[] {
  const queries = [...doc.pools, ...doc.channels.flatMap((c) => c.pools.filter((p) => !isShared(p)))].map((p) =>
    typeof p === "string" ? "" : p.query,
  );
  const names = queries.flatMap((q) => [...q.matchAll(/library_name:"([^"]+)"/g)].map((m) => m[1]));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
