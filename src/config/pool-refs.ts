import type { ChannelConfig, PoolConfig } from "./schema";

// Shared pools. The config has one library of pools (`pools`); each channel
// lists, in declaration order, the pools it declares to ErsatzTV: a shared
// pool's key, or a full pool of its own (a channel-only pool, or its own
// version of a shared one). Order matters: ErsatzTV seeds each pool's shuffle
// with its declaration index.
//
// Type-only imports from ./schema: schema.ts imports this file.

/** One entry of a channel's pool list. */
export type ChannelPool = string | PoolConfig;

export const poolKeyOf = (p: ChannelPool) => (typeof p === "string" ? p : p.key);
export const isShared = (p: ChannelPool): p is string => typeof p === "string";

/** The channel's pools as ErsatzTV gets them. A shared key missing from the library is left out (validation reports it). */
export function resolvePools(ch: Pick<ChannelConfig, "pools">, library: readonly PoolConfig[]): PoolConfig[] {
  const byKey = new Map(library.map((p) => [p.key, p]));
  return ch.pools.flatMap((p) => {
    if (!isShared(p)) return [p];
    const shared = byKey.get(p);
    return shared ? [shared] : [];
  });
}

/** The channel with its pool list resolved: what the planner and the renderer content work from. */
export const resolveChannel = <C extends Pick<ChannelConfig, "pools">>(ch: C, library: readonly PoolConfig[]): Omit<C, "pools"> & { pools: PoolConfig[] } => ({
  ...ch,
  pools: resolvePools(ch, library),
});

const isPool = (v: unknown): v is PoolConfig =>
  !!v && typeof v === "object" && typeof (v as PoolConfig).key === "string" && typeof (v as PoolConfig).query === "string";

const sameDefinition = (a: PoolConfig, b: PoolConfig) =>
  a.kind === b.kind && a.query.trim() === b.query.trim() && a.order === b.order && (a.note ?? "").trim() === (b.note ?? "").trim();

/**
 * A config saved before shared pools: every channel's pools are its own. A pool
 * defined the same way on every channel that has it becomes shared, and those
 * channels list its key in the same place; a pool defined differently on two
 * channels stays each channel's own. Channels keep their declaration order.
 * Works on the raw document (import) as well as on a parsed one.
 */
export function hoistSharedPools<D extends { channels?: unknown }>(doc: D): D & { pools: PoolConfig[] } {
  const channels = Array.isArray(doc.channels) ? (doc.channels as { pools?: unknown }[]) : [];
  const defs = new Map<string, PoolConfig[]>();
  for (const c of channels)
    for (const p of Array.isArray(c?.pools) ? c.pools : []) if (isPool(p)) defs.set(p.key, [...(defs.get(p.key) ?? []), p]);

  const library: PoolConfig[] = [];
  for (const [, list] of defs) if (list.every((p) => sameDefinition(p, list[0]))) library.push({ ...list[0] });
  const shared = new Set(library.map((p) => p.key));

  return {
    ...doc,
    pools: library,
    channels: channels.map((c) =>
      c && typeof c === "object" && Array.isArray(c.pools)
        ? { ...c, pools: c.pools.map((p: unknown) => (isPool(p) && shared.has(p.key) ? p.key : p)) }
        : c,
    ),
  };
}
