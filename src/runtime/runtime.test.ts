import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseConfigText } from "@/config/io";
import { configSchema, type ConfigDoc } from "@/config/schema";
import { classify, type VlrEvent } from "@/events/classify";
import { planNetwork } from "@/planner/plan";
import { clock12, HOUR, MIN, toInstant } from "@/planner/time";
import { gameLine, matchup } from "@/planner/describe";
import type { Match, MatchDetails } from "@/planner/types";
import { blocksOnAir, readStreamlink, START_AHEAD_MS, twitchName } from "./live-watch";
import { contentFor, liveSignature, rendererSteps } from "./plan-service";
import { signatureDiff } from "./replan";
import { channelIds, dropReplacementChars, parseXmltvTime, rewriteXmltv } from "./xmltv";

const fx = JSON.parse(fs.readFileSync(new URL("../planner/fixtures/na-qualifier-2026-12-02.json", import.meta.url), "utf8")) as {
  capturedAt: string;
  events: VlrEvent[];
  matches: Match[];
  details: Record<string, MatchDetails>;
};
const doc = configSchema.parse(parseConfigText(fs.readFileSync("config/sample.yaml", "utf8"))) as ConfigDoc;
const events = classify(fx.events, doc).filter((e) => e.vlrEventId === 3179);
const plan = planNetwork({ doc, events, matches: fx.matches, details: new Map(Object.entries(fx.details)), now: Date.parse(fx.capturedAt) });
const vct = plan.channels.find((c) => c.channel.role === "vct")!;
const firstLive = vct.placements[0];
const at = (wall: number) => toInstant(wall, plan.tz);

describe("renderer plan", () => {
  const content = contentFor(doc, vct.channel.number)!;

  it("declares the carried relays from their broadcasts, then the channel's pools", () => {
    expect(content.pools[0]).toEqual({ key: "LIVE_AMERICAS", kind: "search", query: expect.stringContaining("library_id:24"), order: "chronological" });
    expect(content.pools.map((p) => p.key)).toContain("FILLER");
    expect(content.dayparts.length).toBe(vct.channel.dayparts.length);
  });

  it("declares POSTGAME last (RECAP's query), so the other pools keep their shuffle seeds", () => {
    const keys = content.pools.map((p) => p.key);
    expect(keys.at(-1)).toBe("POSTGAME");
    const recap = content.pools.find((p) => p.key === "RECAP")!;
    expect(content.pools.at(-1)).toEqual({ ...recap, key: "POSTGAME" });
    expect(content.stableShuffle).toBe(true);
  });

  it("uses Settings → Filler as every channel's FILLER pool when set", () => {
    const own = content.pools.find((p) => p.key === "FILLER");
    expect(own?.query).toBe("(library_id:18) AND NOT state:FileNotFound AND NOT state:Unavailable");
    const set = { ...doc, settings: { ...doc.settings, fillerQuery: 'library_name:"Ads"' } };
    const pools = contentFor(set, vct.channel.number)!.pools.filter((p) => p.key === "FILLER");
    expect(pools).toEqual([{ key: "FILLER", kind: "search", query: '(library_name:"Ads") AND NOT state:FileNotFound AND NOT state:Unavailable', order: "shuffle" }]);
  });

  it("leaves ErsatzTV's trash (deleted files) and unavailable items out of every search", () => {
    for (const p of content.pools.filter((p) => p.kind === "search")) {
      expect(p.query).toMatch(/^\(.+\) AND NOT state:FileNotFound AND NOT state:Unavailable$/);
    }
  });

  it("gives local times with offsets, a relay-missing fill on live pads, and never an undeclared pool", () => {
    const { steps, warnings } = rendererSteps(vct, plan.tz, new Set(content.pools.map((p) => p.key)));
    const live = steps.find((s) => s.op === "pad" && s.content === "LIVE_AMERICAS");
    expect(live).toMatchObject({ until: expect.stringMatching(/-05:00$/), fill: { pools: expect.arrayContaining(["FILLER"]), title: expect.stringContaining("(relay missing)") } });
    expect(warnings).toEqual([]);

    const without = rendererSteps(vct, plan.tz, new Set(content.pools.map((p) => p.key).filter((k) => k !== "PLATCHAT")));
    expect(without.steps.some((s) => s.op === "count" && s.content === "PLATCHAT")).toBe(false);
    expect(without.warnings[0]).toMatch(/PLATCHAT isn't declared/);
  });

  it("signs only the live stretches still ahead, and says what changed", () => {
    const all = liveSignature(vct, plan.tz, plan.from - 2 * 24 * 3600_000, plan.to + 2 * 24 * 3600_000);
    expect(all.length).toBe(vct.placements.length);
    expect(liveSignature(vct, plan.tz, firstLive.end, plan.to + 2 * 24 * 3600_000).length).toBe(all.length - 1);
    expect(signatureDiff(all, all.slice(1))).toEqual({ gone: [all[0]], added: [] });
  });
});

describe("live-end watch", () => {
  it("finds the block on air on every channel that carries it", () => {
    const onAir = blocksOnAir(plan, at(firstLive.start) + 60 * 60_000);
    const americas = onAir.find((b) => b.liveKey === "LIVE_AMERICAS")!;
    expect(americas.id).toBe(`${firstLive.block.title}|2026-12-02`);
    expect(americas.twitch).toBe("valorant_americas");
    // the Main Event airs the Red Bull feed meanwhile (VCT has the Americas one)
    expect(americas.channels).toEqual(["102"]);
    expect(onAir.find((b) => b.liveKey === "LIVE_REDBULL")?.channels).toEqual(["101"]);
    expect(blocksOnAir(plan, at(firstLive.start) - 60_000).some((b) => b.liveKey === "LIVE_AMERICAS")).toBe(false);
    // with an ads stream, a block about to start is checked already, so the relay knows at its start
    expect(blocksOnAir(plan, at(firstLive.start) - 60_000, START_AHEAD_MS).some((b) => b.liveKey === "LIVE_AMERICAS")).toBe(true);
  });

  it("reads streamlink like the script: streams = online, 'No playable streams' = offline, else unsure", () => {
    expect(readStreamlink('{"streams": {"best": {}}}')).toBe(true);
    expect(readStreamlink('{"error": "No playable streams found on this URL: https://twitch.tv/x"}')).toBe(false);
    expect(readStreamlink('{"error": "Unable to open URL: 500"}')).toBeNull();
    expect(readStreamlink("not json")).toBeNull();
    expect(twitchName("https://www.twitch.tv/Valorant_Americas/")).toBe("valorant_americas");
    expect(twitchName("*")).toBeNull();
  });
});

describe("XMLTV", () => {
  it("writes each match as time, teams, best-of and stage, and a stage for a match without teams", () => {
    const game = (team1: string, team2: string, series: string, bo = 3) =>
      ({ match: { id: "1", eventId: 1, timestamp: null, series, team1, team2, status: "Upcoming" }, start: 0, bo, streamsKnown: true });
    expect(gameLine(game("Cloud9", "YFP", "Upper Semifinals"))).toBe("Cloud9 vs YFP · Best of 3 · Upper Semifinals");
    expect(gameLine(game("TBD", "TBD", "Grand Final", 5))).toBe("Grand Final · Best of 5 · teams to be decided");
    expect(gameLine(game("Cloud9", "TBD", "Lower Final"))).toBe("Cloud9 vs TBD · Best of 3 · Lower Final");
    expect(matchup(game("TBD", "TBD", "Grand Final"))).toBe("Grand Final");
    expect([clock12(17 * HOUR), clock12(0), clock12(12 * HOUR + 15 * MIN)]).toEqual(["5:00 PM", "12:00 AM", "12:15 PM"]);
  });

  const xmltvTime = (instant: number) => {
    const wall = new Date(instant - 5 * 3600_000).toISOString().replace(/\D/g, "").slice(0, 14);
    return `${wall} -0500`;
  };
  const start = at(firstLive.start);
  const source = `<?xml version="1.0" encoding="UTF-8"?>
<tv generator-info-name="ErsatzTV">
  <channel id="C102.66.ersatztv.org">
    <display-name>102 TESN VCT</display-name>
    <display-name>102</display-name>
    <display-name>TESN VCT</display-name>
  </channel>
  <programme start="${xmltvTime(start)}" stop="${xmltvTime(at(firstLive.end))}" channel="C102.66.ersatztv.org">
    <title lang="en">LIVE · ${firstLive.title}</title>
    <category lang="en">Movie</category>
    <icon src="http://x/logo.png" />
  </programme>
  <programme start="${xmltvTime(at(firstLive.end))}" stop="${xmltvTime(at(firstLive.end) + 1800_000)}" channel="C102.66.ersatztv.org">
    <title lang="en">VCT Recap</title>
  </programme>
</tv>`;

  it("maps ErsatzTV's channel ids to TESN numbers and reads XMLTV times", () => {
    expect([...channelIds(source, ["101", "102"])]).toEqual([["C102.66.ersatztv.org", "102"]]);
    expect(parseXmltvTime(xmltvTime(start))).toBe(start);
  });

  it("rewrites live programmes: no prefix, match-ups, match list, live flag; other programmes untouched", () => {
    const { xml, live, enriched } = rewriteXmltv(source, plan);
    expect([live, enriched]).toEqual([1, 1]);
    expect(xml).not.toContain("LIVE · ");
    const prog = /<programme[\s\S]*?<\/programme>/.exec(xml)![0];
    expect(prog).toContain(`<title lang="en">${firstLive.title}</title>`);
    expect(prog).toMatch(/<sub-title lang="en">.+ vs .+<\/sub-title>/);
    expect(prog).toMatch(/<desc lang="en">\d{1,2}:\d\d [AP]M .+ vs .+ · Best of \d/);
    expect(prog).toContain("<category lang=\"en\">Esports</category>");
    expect(prog).not.toContain("Movie");
    expect(prog).toContain('<icon src="http://x/logo.png" />');
    expect(prog.trim().endsWith("<live />\n  </programme>")).toBe(true);
    expect(xml).toContain('<title lang="en">VCT Recap</title>');
  });

  it("gives a custom show's programme its description and categories, and leaves its title", () => {
    // 102's morning daypart airs Best of VCT: the next day at 06:00
    const showDoc = {
      ...doc,
      channels: doc.channels.map((c) =>
        c.role === "vct" ? { ...c, dayparts: c.dayparts.map((d) => (d.label === "MORNING" ? { ...d, pool: "BEST_OF_VCT" } : d)) } : c,
      ),
    };
    const p2 = planNetwork({ doc: showDoc, events, matches: fx.matches, details: new Map(Object.entries(fx.details)), now: Date.parse(fx.capturedAt) });
    const seg = p2.channels.find((c) => c.channel.role === "vct")!.segments.find((s) => s.label === "Best of VCT")!;
    const xml = `<tv><channel id="C102.66.ersatztv.org"><display-name>102</display-name></channel>
  <programme start="${xmltvTime(at(seg.start) + 60_000)}" stop="${xmltvTime(at(seg.end))}" channel="C102.66.ersatztv.org">
    <title lang="en">Best of VCT</title>
    <desc lang="en">Item description</desc>
    <category lang="en">Movie</category>
  </programme>
</tv>`;
    const out = rewriteXmltv(xml, p2);
    expect(out.shows).toBe(1);
    const prog = /<programme[\s\S]*?<\/programme>/.exec(out.xml)![0];
    expect(prog).toContain('<title lang="en">Best of VCT</title>');
    expect(prog).toContain('<desc lang="en">The best of VCT, old and new.</desc>');
    expect(prog).toContain('<category lang="en">Esports</category>');
    expect(prog).not.toContain("Movie");
    expect(prog).not.toContain("Item description");
  });

  it("never writes a score", () => {
    const { xml } = rewriteXmltv(source, plan);
    const text = [...xml.matchAll(/<(?:sub-title|desc)[^>]*>([\s\S]*?)</g)].map((m) => m[1]).join("\n");
    expect(text).toContain(" vs ");
    expect(text).not.toMatch(/\d\s*[–-]\s*\d/);
  });

  const R = String.fromCharCode(0xfffd);
  it("drops the U+FFFD marks ErsatzTV writes in place of emojis", () => {
    const x = dropReplacementChars(
      `<title lang="en">${R}What If Hush ISN&#39;T GOOD?!${R}</title><desc>A ${R} B</desc><title>PROBLEM...${R}</title><title>Plain</title>`,
    );
    expect(x).toBe('<title lang="en">What If Hush ISN&#39;T GOOD?!</title><desc>A B</desc><title>PROBLEM...</title><title>Plain</title>');
    const { xml } = rewriteXmltv(source.replace("VCT Recap", `${R} VCT Recap ${R}`), plan);
    expect(xml).toContain('<title lang="en">VCT Recap</title>');
    expect(xml).not.toContain(R);
  });
});
