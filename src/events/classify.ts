import type { ConfigDoc, FeedConfig } from "@/config/schema";

/** An event as vlrggapi lists it (cached in vlr_event). */
export type VlrEvent = {
  id: number;
  title: string;
  status: string;
  regionCode: string | null;
  dates: string | null;
  url: string | null;
};

export type ResolvedEvent = {
  vlrEventId: number;
  vlrTitle: string;
  /** Block title: override, else the vlr title without the "VCT 2027:" season prefix. */
  title: string;
  status: string;
  dates: string | null;
  url: string | null;
  /** False when the event is only known from an override (vlrggapi no longer lists it). */
  listed: boolean;
  included: boolean;
  tier: number | null;
  tierSource: string; // the rule pattern, "override" or "no rule matched"
  region: string | null;
  regionName: string | null;
  regionRank: number | null;
  regionSource: string;
  /** The first of the region's sub-regions whose pattern matches (e.g. brazil), or null: region-wide. */
  subregion: string | null;
  subregionName: string | null;
  /** "Americas · Brazil", or just "Americas". */
  scopeName: string | null;
  /**
   * Would go live but has no broadcast to air on (its region's, or its
   * sub-region's if that uses the region's). False for a sub-region kept off
   * air on purpose: no broadcast of its own and not using the region's.
   */
  waitingForBroadcast: boolean;
  /** Feeds in matching order: the sub-region's broadcasts, the region's (if it uses them), then the event's extra feeds. */
  feeds: FeedConfig[];
  live: boolean;
  /** Why the event is or isn't carried live, in one line. */
  reason: string;
  overridden: boolean;
};

const re = (pattern: string) => new RegExp(pattern, "i");

export function displayTitle(vlrTitle: string): string {
  return vlrTitle.replace(/^VCT \d{4}:\s*/i, "VCT ").trim();
}

/**
 * Pure: vlr events + config → what TESN does with each event. Ordered like
 * the live decision: carried events first (by tier, region rank), then the rest.
 */
export function classify(
  events: VlrEvent[],
  doc: Pick<ConfigDoc, "classification" | "regions" | "eventOverrides">,
): ResolvedEvent[] {
  const { classification: c, regions, eventOverrides } = doc;
  const include = re(c.include);
  const overrides = new Map(eventOverrides.map((o) => [o.vlrEventId, o]));

  // events only known through an override still show up (e.g. vlr dropped them)
  const all: (VlrEvent & { listed: boolean })[] = events.map((e) => ({ ...e, listed: true }));
  for (const o of eventOverrides) {
    if (!events.some((e) => e.id === o.vlrEventId))
      all.push({
        id: o.vlrEventId,
        title: o.title ?? `vlr event ${o.vlrEventId}`,
        status: "not listed",
        regionCode: null,
        dates: null,
        url: null,
        listed: false,
      });
  }

  const out = all.map((e): ResolvedEvent => {
    const o = overrides.get(e.id);
    const included = include.test(e.title);

    const tierRule = c.tierRules.find((r) => re(r.pattern).test(e.title));
    const tier = o?.tier ?? tierRule?.tier ?? null;
    const tierSource = o?.tier ? "override" : tierRule ? tierRule.pattern : "no rule matched";

    const regionByRule = regions.find((r) => re(r.pattern).test(e.title));
    const region = o?.region ? regions.find((r) => r.key === o.region) : regionByRule;
    const regionSource = o?.region ? "override" : regionByRule ? regionByRule.pattern : "no region matched";

    const sub = region?.subregions.find((s) => re(s.pattern).test(e.title)) ?? null;
    const scopeName = region ? (sub ? `${region.name} · ${sub.name}` : region.name) : null;
    const official = sub ? [...sub.broadcasts, ...(sub.useRegionBroadcasts ? region!.broadcasts : [])] : (region?.broadcasts ?? []);
    const feeds = [...official, ...(o?.extraFeeds ?? [])];
    const offAir = !!sub && !sub.useRegionBroadcasts && sub.broadcasts.length === 0;

    let reason: string;
    let live = false;
    if (o?.ignore) reason = "Ignored (override)";
    else if (!included && !o) reason = "Not a VCT event (include rule)";
    else if (tier === null) reason = "No tier rule matched";
    else if (tier > c.minLiveTier) reason = `T${tier}: below the live cut-off (T${c.minLiveTier})`;
    else if (!region && feeds.length === 0) reason = "No region matched";
    else if (feeds.length === 0 && offAir) reason = `${scopeName} isn't aired (no broadcast of its own)`;
    else if (feeds.length === 0) reason = `No official broadcast configured for ${scopeName}`;
    else {
      live = true;
      reason = `Live: matches on ${feeds.map((f) => f.liveKey).join(" / ")} air`;
    }

    return {
      vlrEventId: e.id,
      vlrTitle: e.title,
      title: o?.title ?? displayTitle(e.title),
      status: e.status,
      dates: e.dates,
      url: e.url,
      listed: e.listed,
      included: included || !!o,
      tier,
      tierSource,
      region: region?.key ?? null,
      regionName: region?.name ?? null,
      regionRank: region?.rank ?? null,
      regionSource,
      subregion: sub?.key ?? null,
      subregionName: sub?.name ?? null,
      scopeName,
      waitingForBroadcast:
        !live && !o?.ignore && (included || !!o) && tier !== null && tier <= c.minLiveTier && feeds.length === 0 && !offAir,
      feeds,
      live,
      reason,
      overridden: !!o,
    };
  });

  const key = (r: ResolvedEvent) => [r.live ? 0 : r.included ? 1 : 2, r.tier ?? 9, r.regionRank ?? 99, r.vlrEventId];
  return out.sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
}
