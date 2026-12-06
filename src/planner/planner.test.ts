import { resolveChannel } from "@/config/pool-refs";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfigText } from "@/config/io";
import { configSchema, type ChannelConfig, type ConfigDoc } from "@/config/schema";
import { classify, type VlrEvent } from "@/events/classify";
import { allocate } from "./allocate";
import { bestOf, channelId, feedFor } from "./blocks";
import { buildChannel } from "./build";
import { planNetwork } from "./plan";
import { hhmm, HOUR, isoLocal, MIN, toInstant, toWall } from "./time";
import type { DayInfo, ShowsInput } from "./shows";
import type { Block, Match, MatchDetails, Step } from "./types";

// vlrggapi as recorded on 2026-12-02 23:55 Toronto, NA qualifier playoffs week (public data, no scores)
const fx = JSON.parse(fs.readFileSync(new URL("./fixtures/na-qualifier-2026-12-02.json", import.meta.url), "utf8")) as {
  capturedAt: string;
  events: VlrEvent[];
  matches: Match[];
  details: Record<string, MatchDetails>;
};
const doc = configSchema.parse(parseConfigText(fs.readFileSync("config/sample.yaml", "utf8"))) as ConfigDoc;
const TZ = "America/Toronto";
const wall = (iso: string) => toWall(Date.parse(iso), TZ);

describe("time", () => {
  it("round-trips wall time, DST days included, like Python's zoneinfo (fold=0)", () => {
    expect(isoLocal(wall("2026-12-03T22:00:00Z"), TZ)).toBe("2026-12-03T17:00:00-05:00");
    expect(isoLocal(wall("2026-07-03T21:00:00Z"), TZ)).toBe("2026-07-03T17:00:00-04:00");
    // 01:30 happens twice on 2026-11-01: fold=0 is the first one (EDT)
    expect(new Date(toInstant(Date.UTC(2026, 10, 1, 1, 30), TZ)).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    // 02:30 doesn't exist on 2026-03-08: zoneinfo keeps the earlier offset (EST)
    expect(new Date(toInstant(Date.UTC(2026, 2, 8, 2, 30), TZ)).toISOString()).toBe("2026-03-08T07:30:00.000Z");
  });
});

describe("official feeds (rule 10)", () => {
  const feeds = doc.regions.find((r) => r.key === "americas")!.broadcasts.concat(doc.eventOverrides[0].extraFeeds);

  it("compares channels exactly", () => {
    expect(channelId("https://www.twitch.tv/Valorant_Americas/")).toBe("twitch.tv/valorant_americas");
    expect(channelId("https://www.youtube.com/@valorant_americas/live")).toBe("youtube.com/@valorant_americas");
    expect(feedFor(["https://twitch.tv/valorant_americas2"], feeds.slice(0, 1))).toBeNull();
  });

  it("sends a match to its feed, others to the catch-all, unknown streams to the first feed", () => {
    expect(feedFor(["https://www.twitch.tv/valorant_americas"], feeds)).toBe(0);
    expect(feedFor(["https://www.twitch.tv/redbull"], feeds)).toBe(1);
    expect(feedFor(["https://www.twitch.tv/zoestol"], feeds)).toBe(1); // "*"
    expect(feedFor([], feeds)).toBe(0);
  });

  it("takes best-of from vlr's map slots, and the series name only when they're unknown", () => {
    const upperFinal = fx.matches.find((m) => m.id === "793741")!; // "Upper Final", a Bo3 on vlr
    expect(bestOf(upperFinal, { streams: [], bo: 3 })).toBe(3);
    expect(bestOf(upperFinal, { streams: [], bo: null })).toBe(5);
    expect(bestOf(upperFinal, undefined)).toBe(5);
  });

  it("accepts official channels pasted as URLs", () => {
    const pasted = [{ ...feeds[0], channels: ["https://www.twitch.tv/Valorant_Americas", "https://www.youtube.com/@valorant_americas/videos"] }];
    expect(feedFor(["https://twitch.tv/valorant_americas"], pasted)).toBe(0);
    expect(feedFor(["https://www.youtube.com/@valorant_americas/live"], pasted)).toBe(0);
    expect(feedFor(["https://www.twitch.tv/valorant_br"], pasted)).toBeNull();
  });
});

describe("blocks and plan on the recorded week", () => {
  const events = classify(fx.events, doc).filter((e) => e.vlrEventId === 3179);
  const plan = planNetwork({
    doc,
    events,
    matches: fx.matches,
    details: new Map(Object.entries(fx.details)),
    now: Date.parse(fx.capturedAt),
  });
  const blocks = plan.blocks.map((b) => `${b.key} ${isoLocal(b.start, TZ).slice(5, 16)} → ${hhmm(b.end)} (${b.games.length})`);

  it("builds one block per feed per day: pre-show, last match's best-of + buffer, quarter-hours", () => {
    expect(blocks).toEqual([
      "LIVE_AMERICAS 12-02T16:30 → 00:00 (2)",
      "LIVE_REDBULL 12-02T16:30 → 00:00 (2)",
      "LIVE_AMERICAS 12-03T16:30 → 23:00 (2)",
      "LIVE_AMERICAS 12-04T16:30 → 23:00 (2)", // Upper Final Bo5 at 17:00, then a Bo3 at 19:30
      "LIVE_AMERICAS 12-05T16:30 → 21:30 (1)", // Lower Final: Bo5
      "LIVE_AMERICAS 12-06T16:30 → 21:30 (1)",
    ]);
  });

  it("airs Red Bull on Main Event while TESN VCT has the Americas feed, then follows TESN VCT", () => {
    const main = plan.channels.find((c) => c.channel.role === "main_event")!;
    expect(main.placements.map((p) => `${p.block.key} ${hhmm(p.start)}`).slice(0, 3)).toEqual([
      "LIVE_REDBULL 16:30",
      "LIVE_AMERICAS 16:30",
      "LIVE_AMERICAS 16:30",
    ]);
  });

  it("moves Plat Chat after the recap when a live block covers 19:00", () => {
    const vct = plan.channels.find((c) => c.channel.role === "vct")!;
    const shows = vct.steps.filter((s) => s.op === "count").map((s) => isoLocal(s.at, TZ).slice(5, 16));
    expect(shows).toEqual(["12-03T00:30", "12-03T23:30", "12-04T23:30", "12-05T22:00"]);
  });
});

describe("allocation", () => {
  const block = (key: string, start: number, end: number, tier: number): Block => ({
    key,
    title: key,
    eventId: 1,
    feed: doc.regions[1].broadcasts[0],
    rank: [tier, 1, 0],
    start,
    end,
    liveEnd: null,
    games: [],
    also: [],
  });
  const t = (h: number) => Date.UTC(2026, 11, 5, h);

  it("shows the best block the VCT channel isn't on, and marks a resumed block (continued)", () => {
    const vct = block("LIVE_AMERICAS", t(10), t(20), 4);
    const masters = block("LIVE_MASTERS", t(12), t(14), 2);
    const emea = block("LIVE_EMEA", t(11), t(18), 3);
    const out = allocate([vct, emea, masters], new Set(["LIVE_AMERICAS"]));
    expect(out.map((p) => `${new Date(p.start).getUTCHours()}-${new Date(p.end).getUTCHours()} ${p.title}`)).toEqual([
      "10-11 LIVE_AMERICAS",
      "11-12 LIVE_EMEA",
      "12-14 LIVE_MASTERS",
      "14-18 LIVE_EMEA (continued)",
      "18-20 LIVE_AMERICAS (continued)",
    ]);
  });
});

describe("channel build", () => {
  const channel = (over: Partial<ChannelConfig>): ChannelConfig => ({ ...resolveChannel(doc.channels.find((c) => c.role === "vct")!, doc.pools), ...over });
  const start = Date.UTC(2026, 11, 7, 6); // Monday 06:00, wall

  it("plays the day grid around an anchored show at its time when nothing is live", () => {
    const plan = buildChannel({ channel: channel({ liveKeys: [] }), blocks: [], vctKeys: new Set(), recapMinutes: 30, now: start, finish: start + 24 * HOUR });
    expect(plan.segments.map((s) => `${hhmm(s.start)} ${s.kind} ${s.label}`)).toEqual([
      "06:00 daypart MORNING",
      "12:00 daypart SHOWS",
      "17:00 daypart REPLAY",
      "19:00 show PLATCHAT",
      "20:00 daypart SHOWS",
      "21:00 daypart SHOWS_NEW",
      "23:00 daypart OVERNIGHT",
    ]);
    expect(plan.steps.find((s) => s.op === "count")).toMatchObject({ content: "PLATCHAT", at: start + 13 * HOUR });
  });

  it("airs a weekly show only on its days, and keeps the day grid on the others", () => {
    const weekly = channel({ liveKeys: [], anchoredShows: [{ pool: "PLATCHAT", time: "19:00", slidesAfterLive: true, days: ["wed", "sat"] }] });
    const plan = buildChannel({ channel: weekly, blocks: [], vctKeys: new Set(), recapMinutes: 30, now: start, finish: start + 7 * 24 * HOUR });
    const shows = plan.steps.filter((s) => s.op === "count").map((s) => isoLocal(s.at, "UTC").slice(0, 16));
    expect(shows).toEqual(["2026-12-09T19:00", "2026-12-12T19:00"]); // Monday 7th: Wed 9th and Sat 12th only
    expect(plan.segments.filter((s) => s.kind === "show").length).toBe(2); // the other days: the grid
  });

  it("caps the recap at the next block, and starts the next block on time", () => {
    const b1 = { ...planBlock("LIVE_AMERICAS", start + 4 * HOUR, start + 6 * HOUR) };
    const b2 = { ...planBlock("LIVE_AMERICAS", start + 6 * HOUR + 15 * MIN, start + 8 * HOUR) };
    const plan = buildChannel({ channel: channel({}), blocks: [b1, b2], vctKeys: new Set(), recapMinutes: 30, now: start, finish: start + 10 * HOUR });
    expect(plan.segments.filter((s) => s.kind !== "daypart").map((s) => `${hhmm(s.start)}-${hhmm(s.end)} ${s.kind}`)).toEqual([
      "10:00-12:00 live",
      "12:00-12:15 recap",
      "12:15-14:00 live",
      "14:00-14:30 recap",
    ]);
  });

  it("keeps the slot when a broadcast ends early: post-game until its end, then the same schedule as planned", () => {
    const block = planBlock("LIVE_AMERICAS", start + 4 * HOUR, start + 8 * HOUR); // 10:00-14:00
    const finish = start + 30 * HOUR;
    const planned = buildChannel({ channel: channel({}), blocks: [block], vctKeys: new Set(), recapMinutes: 30, now: start, finish });
    // ended at 11:40, rebuilt (reset) at 11:46
    const ended = { ...block, liveEnd: start + 5 * HOUR + 40 * MIN };
    const rebuilt = buildChannel({ channel: channel({}), blocks: [ended], vctKeys: new Set(), recapMinutes: 30, now: start + 5 * HOUR + 46 * MIN, finish });

    expect(rebuilt.segments.slice(0, 2).map((s) => `${hhmm(s.start)}-${hhmm(s.end)} ${s.kind}`)).toEqual(["11:46-14:00 postgame", "14:00-14:30 recap"]);
    const post = rebuilt.steps.filter((s) => s.op !== "pad" || s.content !== "LIVE_AMERICAS").slice(0, 3);
    expect(post).toMatchObject([
      { op: "epg_start", title: "LIVE · Test" },
      { op: "pad", content: "POSTGAME", until: block.end, trim: true },
      { op: "epg_stop" },
    ]);
    // from the slot's end on (the post-game's closing epg_stop belongs to the slot)
    const isPostgame = (s: Step | undefined) => s?.op === "pad" && s.content === "POSTGAME";
    const after = (steps: Step[]) =>
      steps
        .filter((s, i) => s.at >= block.end && !(s.op === "epg_stop" && isPostgame(steps[i - 1])))
        .map((s) => JSON.stringify({ ...s, at: undefined }));
    expect(after(rebuilt.steps)).toEqual(after(planned.steps));
    expect(after(planned.steps).length).toBeGreaterThan(10);
  });

  it("a slot whose broadcast ended before it started is all post-game", () => {
    const block = { ...planBlock("LIVE_AMERICAS", start + 4 * HOUR, start + 8 * HOUR), liveEnd: start + 4 * HOUR };
    const plan = buildChannel({ channel: channel({}), blocks: [block], vctKeys: new Set(), recapMinutes: 30, now: start + 4 * HOUR, finish: start + 9 * HOUR });
    expect(plan.segments.slice(0, 2).map((s) => `${hhmm(s.start)}-${hhmm(s.end)} ${s.kind}`)).toEqual(["10:00-14:00 postgame", "14:00-14:30 recap"]);
  });

  function planBlock(key: string, s: number, e: number): Block {
    return { key, title: "Test", eventId: 1, feed: doc.regions[1].broadcasts[0], rank: [4, 1, 0], start: s, end: e, liveEnd: null, games: [], also: [] };
  }
});

describe("custom shows", () => {
  const vctChannel = resolveChannel(doc.channels.find((c) => c.role === "vct")!, doc.pools);
  const start = Date.UTC(2026, 11, 7, 6); // Monday 06:00, wall
  const show = (key: string) => doc.shows.find((s) => s.key === key)!;
  const morning = (pool: string) => ({
    ...vctChannel,
    dayparts: vctChannel.dayparts.map((d) => (d.label === "MORNING" ? { ...d, pool } : d)),
    anchoredShows: [],
  });
  const days = (entries: [string, { teams?: [string, string][]; live?: boolean }][]): DayInfo =>
    new Map(
      entries.map(([d, v]) => [
        d,
        { matches: (v.teams ?? []).map(([team1, team2], i) => ({ start: Date.parse(`${d}T17:00:00Z`) + i * HOUR, team1, team2, series: "Upper Final" })), live: !!v.live },
      ]),
    );
  const build = (ch: ChannelConfig, d: DayInfo, over: Partial<ShowsInput> = {}, blocks: Block[] = [], hours = 24) =>
    buildChannel({
      channel: ch,
      blocks,
      vctKeys: new Set(),
      recapMinutes: 30,
      now: start,
      finish: start + hours * HOUR,
      shows: { shows: doc.shows, liveShows: doc.liveShows, graphics: doc.graphics, days: d, ...over },
    });

  it("airs a daypart's show as one show step, with its guide texts filled in", () => {
    const plan = build(morning("YESTERDAYS_GAMES"), days([["2026-12-06", { teams: [["YFP", "ENVY"]] }]]));
    const step = plan.steps[0];
    expect(step).toMatchObject({ op: "show", at: start, until: start + 6 * HOUR, fallback: "SHOWS" });
    if (step.op !== "show") throw new Error();
    expect(step.candidates.map((c) => c.key)).toEqual(["YESTERDAYS_GAMES"]);
    expect(step.candidates[0]).toMatchObject({
      title: "Yesterday's Games",
      segments: [{ pool: "HIGHLIGHTS_1D", mode: "fill", fallback: "SHOWS" }],
      breaks: { between: "items", minSeconds: 60, maxSeconds: 90 },
      ending: "bumper",
      bumper: "BUMPERS",
    });
    expect(plan.segments[0]).toMatchObject({ kind: "show", label: "Yesterday's Games", guide: { desc: "Every VCT match from yesterday, in order: 17:00 YFP vs ENVY" } });
  });

  it("airs the `otherwise` show when the condition fails, and the daypart's pool when nothing can air", () => {
    const none = build(morning("YESTERDAYS_GAMES"), days([]));
    expect(none.steps[0]).toMatchObject({ op: "show", candidates: [{ key: "BEST_OF_VCT" }] });
    const lone = build(morning("YESTERDAYS_GAMES"), days([]), { shows: doc.shows.map((s) => (s.key === "YESTERDAYS_GAMES" ? { ...s, otherwise: null } : s)) });
    expect(lone.segments[0]).toMatchObject({ kind: "daypart", content: "SHOWS", end: start + 6 * HOUR });
  });

  it("sends every candidate a poolHasItems show may fall back to (the renderer checks the pools)", () => {
    const plan = build(morning("CLASSIC_REWIND"), days([]));
    const step = plan.steps[0];
    if (step.op !== "show") throw new Error();
    expect(step.candidates.map((c) => [c.key, c.requireItems])).toEqual([
      ["CLASSIC_REWIND", true],
      ["BEST_OF_VCT", false],
    ]);
    expect(plan.segments[0].estimated).toBe(true); // overrun: the end is an estimate
  });

  it("uses a {teams} pool's copy for the show's day, and skips the show on a day without teams", () => {
    const d = days([["2026-12-07", { teams: [["Sentinels", "Cloud9"]] }]]);
    const plan = build(morning("MATCHUP_PREVIEW"), d);
    expect(plan.steps[0]).toMatchObject({ op: "show", candidates: [{ segments: [{ pool: "TEAM_HIGHLIGHTS@2026-12-07" }] }] });
    expect(build(morning("MATCHUP_PREVIEW"), days([])).segments[0]).toMatchObject({ kind: "daypart", content: "SHOWS" });
  });

  it("airs a pre-game show ending at the live block's start, then the recap show after it", () => {
    const block: Block = { key: "LIVE_AMERICAS", title: "Test", eventId: 1, feed: doc.regions[1].broadcasts[0], rank: [4, 1, 0], start: start + 10 * HOUR, end: start + 12 * HOUR, liveEnd: null, games: [], also: [] };
    const d = days([["2026-12-07", { teams: [["Sentinels", "Cloud9"]], live: true }]]);
    const plan = build({ ...vctChannel, anchoredShows: [] }, d, { liveShows: { ...doc.liveShows, pregame: "MATCHUP_PREVIEW", pregameMinutes: 30 } }, [block], 13);
    const around = plan.segments.filter((s) => s.start >= start + 9 * HOUR).map((s) => `${hhmm(s.start)}-${hhmm(s.end)} ${s.kind} ${s.label}`);
    expect(around).toEqual(["15:30-16:00 show Matchup Preview", "16:00-18:00 live Test", "18:00-18:30 recap VCT Recap", "18:30-19:00 daypart REPLAY"]);
  });

  it("anchors a show for its length, and keeps the built-in recap as the plain steps the scripts used", () => {
    const ch = { ...vctChannel, anchoredShows: [{ pool: "WEEK_IN_VCT", time: "19:00", slidesAfterLive: true, days: ["mon" as const] }] };
    const plan = build(ch, days([]));
    expect(plan.segments.find((s) => s.label === "Week in VCT")).toMatchObject({ start: start + 13 * HOUR, end: start + 15 * HOUR });
    expect(show("VCT_RECAP").rundown[0].pool).toBe("RECAP");
  });
});
