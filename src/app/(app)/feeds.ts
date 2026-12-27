import type { ChannelConfig, ConfigDoc, EventOverride, FeedConfig, RegionConfig, SubregionConfig } from "@/config/schema";

/** A feed with what owns it: a region (official broadcast) or an event override (extra feed). */
export type FeedEntry = {
  feed: FeedConfig;
  title: string;
  owner:
    | { kind: "region"; region: RegionConfig; subregion: SubregionConfig | null }
    | { kind: "event"; override: EventOverride };
  /** The page listing it (and where it goes after being deleted). */
  ownerHref: string;
  ownerLabel: string;
  /** File title for its remote stream when it has no relay search yet. */
  suggestedTitle: string;
};

const words = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function feedEntries(doc: ConfigDoc): FeedEntry[] {
  return [
    ...doc.regions.flatMap((region) =>
      [null, ...region.subregions].flatMap((subregion) =>
        (subregion ?? region).broadcasts.map((feed): FeedEntry => {
          const scope = subregion?.name ?? region.name;
          return {
            feed,
            title: `${scope} broadcast${feed.suffix}`,
            owner: { kind: "region", region, subregion },
            ownerHref: `/broadcasts/regions/${region.key}`,
            ownerLabel: subregion ? `${region.name} · ${subregion.name}` : region.name,
            suggestedTitle: `VCT ${scope}${words(feed.suffix) ? ` ${words(feed.suffix)}` : ""}`,
          };
        }),
      ),
    ),
    ...doc.eventOverrides.flatMap((override) =>
      override.extraFeeds.map(
        (feed): FeedEntry => ({
          feed,
          title: `${words(feed.suffix) || "Extra feed"} · ${override.title ?? `event ${override.vlrEventId}`}`,
          owner: { kind: "event", override },
          ownerHref: `/events/${override.vlrEventId}`,
          ownerLabel: override.title ?? `Event ${override.vlrEventId}`,
          suggestedTitle: `${words(feed.suffix) || `Event ${override.vlrEventId}`} Feed`,
        }),
      ),
    ),
  ];
}

export const carriedBy = (doc: ConfigDoc, key: string): ChannelConfig[] =>
  doc.channels.filter((c) => c.liveKeys.includes(key));

/** One-line relay state, for badges. */
export function relayState(feed: FeedConfig): { tone: "ok" | "warn" | "info"; label: string } {
  if (!feed.relaySearch) return { tone: "warn", label: "no relay" };
  if (!feed.remoteStreamYaml) return { tone: "info", label: "relay search set" };
  return { tone: "ok", label: "relay ready" };
}
