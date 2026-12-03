import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_CLASSIFICATION, DEFAULT_REGIONS } from "@/config/defaults";
import type { EventOverride, FeedConfig, RegionConfig } from "@/config/schema";
import { classify, displayTitle, type VlrEvent } from "./classify";

// vlrggapi /v2/events?q=upcoming as returned on 2026-12-02 (public data)
const listed: VlrEvent[] = JSON.parse(
  fs.readFileSync(new URL("./fixtures/vlr-events-2026-12-02.json", import.meta.url), "utf8"),
);

const feed = (liveKey: string, channels: string[], suffix = ""): FeedConfig => ({
  liveKey,
  suffix,
  channels,
  twitch: null,
  language: "en",
  relaySearch: null,
  dispatcharrUuid: null,
  remoteStreamYaml: null,
});

const regions = (withBroadcasts: Record<string, FeedConfig[]>): RegionConfig[] =>
  DEFAULT_REGIONS.map((r) => ({ ...r, broadcasts: withBroadcasts[r.key] ?? [] }));

const AMERICAS = feed("LIVE_AMERICAS", ["twitch.tv/valorant_americas"]);
const EMEA = feed("LIVE_EMEA", ["twitch.tv/valorant_emea"]);

const run = (overrides: EventOverride[] = [], b: Record<string, FeedConfig[]> = { americas: [AMERICAS], emea: [EMEA] }) =>
  classify(listed, { classification: DEFAULT_CLASSIFICATION, regions: regions(b), eventOverrides: overrides });
const byId = (events: ReturnType<typeof run>, id: number) => events.find((e) => e.vlrEventId === id)!;

describe("default rules on the real 2026-12-02 event list", () => {
  const events = run();

  it.each([
    [3179, 4, "americas"], // America Kickoff - North America Qualifier Playoffs
    [3233, 4, "emea"], // EMEA Kickoff - Europe Qualifier Playoffs
    [3207, 4, "pacific"], // Pacific Kickoff - SEA Qualifier Playoffs
    [3180, 4, "americas"], // America Kickoff - Last Chance Qualifier
    [3188, 4, "americas"], // America Kickoff - LATAM Final
    [3211, 5, "pacific"], // Pacific Kickoff - Korea Qualifier
    [3177, 5, "emea"], // EMEA Kickoff - Türkiye Qualifier
    [3178, 3, "americas"], // VCT 2027: Americas Kickoff
    [3182, 3, "china"], // VCT 2027: China Kickoff
    [3192, 3, "pacific"], // Pacific Cups 1
    [3161, 2, "international"], // Valorant Masters Seoul 2027
    [3163, 1, "international"], // Valorant Champions 2027
  ])("event %i → T%i %s", (id, tier, region) => {
    const e = byId(events, id);
    expect(e.included).toBe(true);
    expect(e.tier).toBe(tier);
    expect(e.region).toBe(region);
  });

  it.each([
    3128, // Kaizen Valorant Championship: "Championship" contains "Champions"
    3121, // Red Bull Home Ground
    3130, // Spike Series 2026: Convergence EMEA - IBIT (has a region word)
    3247, // TESFED Turkish Cup ("Cup" is a tier word)
    3219, // China National Tournament (has "China")
    3008, // Esports Nations Cup
  ])("non-VCT event %i is never considered", (id) => {
    const e = byId(events, id);
    expect(e.included).toBe(false);
    expect(e.live).toBe(false);
  });

  it("puts T4+ events of regions with a broadcast live, and says why the others aren't", () => {
    expect(byId(events, 3179)).toMatchObject({ live: true, feeds: [AMERICAS] });
    expect(byId(events, 3233)).toMatchObject({ live: true, feeds: [EMEA] });
    expect(byId(events, 3207).reason).toBe("No official broadcast configured for Pacific");
    expect(byId(events, 3211).reason).toBe("T5: below the live cut-off (T4)");
    expect(byId(events, 3128).reason).toBe("Not a VCT event (include rule)");
  });

  it("lists live events first, then by tier and region rank", () => {
    const live = events.filter((e) => e.live);
    expect(events.slice(0, live.length)).toEqual(live);
    const keys = live.map((e) => [e.tier!, e.regionRank!]);
    expect(keys).toEqual([...keys].sort((a, b) => a[0] - b[0] || a[1] - b[1]));
  });
});

describe("sub-regions", () => {
  const events = run();

  it("keeps Brazil and LATAM qualifiers off the Americas broadcast", () => {
    for (const id of [3183, 3184, 3185, 3188]) {
      const e = byId(events, id);
      expect(e).toMatchObject({ region: "americas", live: false, waitingForBroadcast: false, feeds: [] });
      expect(e.reason).toMatch(/^Americas · (Brazil|LATAM) isn't aired/);
    }
    expect(byId(events, 3183).subregion).toBe("brazil");
    expect(byId(events, 3184).subregion).toBe("latam");
  });

  it("airs North America and region-wide Americas events on the Americas broadcast", () => {
    expect(byId(events, 3179)).toMatchObject({ subregion: "na", scopeName: "Americas · North America", live: true, feeds: [AMERICAS] });
    expect(byId(events, 3178)).toMatchObject({ subregion: null, scopeName: "Americas", live: true, feeds: [AMERICAS] });
  });

  it("airs a sub-region on its own broadcast once it has one, before the region's", () => {
    const BR = feed("LIVE_BRAZIL", ["twitch.tv/valorant_br"]);
    const regionsWithBr = regions({ americas: [AMERICAS] }).map((r) =>
      r.key !== "americas"
        ? r
        : { ...r, subregions: r.subregions.map((s) => (s.key === "brazil" ? { ...s, broadcasts: [BR], useRegionBroadcasts: true } : s)) },
    );
    const e = classify(listed, { classification: DEFAULT_CLASSIFICATION, regions: regionsWithBr, eventOverrides: [] }).find(
      (x) => x.vlrEventId === 3183,
    )!;
    expect(e).toMatchObject({ live: true, feeds: [BR, AMERICAS] });
  });

  it("still waits for a broadcast when a region-wide event has none", () => {
    expect(byId(run([], {}), 3178)).toMatchObject({ live: false, waitingForBroadcast: true });
  });
});

describe("overrides", () => {
  const redBull = feed("LIVE_REDBULL", ["twitch.tv/redbull", "*"], " · Red Bull");
  const o = (patch: Partial<EventOverride>): EventOverride => ({
    vlrEventId: 3179,
    ignore: false,
    title: null,
    tier: null,
    region: null,
    extraFeeds: [],
    ...patch,
  });

  it("reproduces the scripts' NA qualifier: rules give T4 Americas, the override adds title and Red Bull", () => {
    const e = byId(run([o({ title: "VCT Americas · NA Qualifier", extraFeeds: [redBull] })]), 3179);
    expect(e).toMatchObject({ title: "VCT Americas · NA Qualifier", tier: 4, regionRank: 1, live: true });
    expect(e.feeds.map((f) => f.liveKey)).toEqual(["LIVE_AMERICAS", "LIVE_REDBULL"]);
  });

  it("can ignore, or force tier and region", () => {
    expect(byId(run([o({ ignore: true })]), 3179)).toMatchObject({ live: false, reason: "Ignored (override)" });
    const forced = byId(run([o({ vlrEventId: 3211, tier: 4, region: "americas" })]), 3211);
    expect(forced).toMatchObject({ tier: 4, tierSource: "override", region: "americas", live: true });
  });

  it("keeps an overridden event vlrggapi no longer lists", () => {
    const e = byId(run([o({ vlrEventId: 999999, title: "Old event", tier: 4, region: "americas" })]), 999999);
    expect(e).toMatchObject({ listed: false, title: "Old event", live: true });
  });
});

it("shortens the season prefix for block titles", () => {
  expect(displayTitle("VCT 2027: America Kickoff - North America Qualifier Playoffs")).toBe(
    "VCT America Kickoff - North America Qualifier Playoffs",
  );
  expect(displayTitle("Valorant Masters Seoul 2027")).toBe("Valorant Masters Seoul 2027");
});
