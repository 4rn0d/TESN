import type { ConfigDoc } from "@/config/schema";
import { resolveChannel } from "@/config/pool-refs";
import type { ResolvedEvent } from "@/events/classify";
import { buildBlocks } from "./blocks";
import { buildChannel, type ChannelPlan, type SimModel } from "./build";
import { DEFAULT_LIVE_SHOWS, DEFAULT_SHOWS } from "@/config/defaults";
import { dayInfo, type DayInfo } from "./shows";
import { DAY, dayKey, isoUtc, parseVlrTimestamp, toInstant, toWall } from "./time";
import type { Block, Match, MatchDetails, Step } from "./types";

export type NetworkPlan = {
  tz: string;
  /** Wall times of the planned window. */
  from: number;
  to: number;
  blocks: Block[];
  channels: ChannelPlan[];
  /** Matches (team names, times) and live days per local day: show conditions and templates. */
  days: DayInfo;
};

export type PlanInput = {
  doc: Pick<ConfigDoc, "settings" | "timing" | "channels"> & Partial<Pick<ConfigDoc, "shows" | "liveShows" | "graphics" | "pools">>;
  events: ResolvedEvent[];
  matches: Match[];
  details: Map<string, MatchDetails>;
  /** Instant (epoch ms) the plan starts at, and how many days it covers. */
  now: number;
  days?: number;
  /** Instant the plan ends at (a renderer build's finish time); overrides `days`. */
  to?: number;
  liveEnds?: Record<string, string>;
  sim?: SimModel;
};

/** Pure: config + classified events + matches → every channel's plan. */
export function planNetwork({ doc, events, matches, details, now, days = 3, to: toInstantMs, liveEnds, sim }: PlanInput): NetworkPlan {
  const tz = doc.settings.timezone;
  const from = toWall(now, tz);
  const to = toInstantMs !== undefined ? toWall(toInstantMs, tz) : from + days * DAY;
  const blocks = buildBlocks({ events, matches, details, timing: doc.timing, tz, now: from, until: to, liveEnds });
  const vctKeys = new Set(doc.channels.find((c) => c.role === "vct")?.liveKeys ?? []);
  // the live events' matches by local day (team names and times only)
  const live = new Set(events.filter((e) => e.live).map((e) => e.vlrEventId));
  const dayMatches = matches.flatMap((m) => {
    const at = m.timestamp && live.has(m.eventId) ? parseVlrTimestamp(m.timestamp) : null;
    return at === null ? [] : [{ start: toWall(at, tz), team1: m.team1, team2: m.team2, series: m.series }];
  });
  const byDay = dayInfo(dayMatches, blocks.map((b) => dayKey(b.start)));
  const shows = { shows: doc.shows ?? DEFAULT_SHOWS, liveShows: doc.liveShows ?? DEFAULT_LIVE_SHOWS, graphics: doc.graphics ?? [], days: byDay };
  // shared pools resolved: the planner sees each channel's pools as ErsatzTV declares them
  const channels = doc.channels.map((ch) => resolveChannel(ch, doc.pools ?? [])).map((channel) =>
    buildChannel({ channel, blocks, vctKeys, recapMinutes: doc.timing.recapMinutes, now: from, finish: to, sim, shows }),
  );
  return { tz, from, to, blocks, channels, days: byDay };
}

/** Steps with UTC instants, as JSON: what the renderer fetches, and what the P2 gate compares. */
export function stepsJson(steps: Step[], tz: string) {
  const at = (wall: number) => isoUtc(toInstant(wall, tz));
  return steps.map((s) => {
    switch (s.op) {
      case "pad":
        return { op: s.op, at: at(s.at), content: s.content, until: at(s.until), fallback: s.fallback, trim: s.trim, stopBeforeEnd: s.stopBeforeEnd, title: s.title };
      case "count":
        return { op: s.op, at: at(s.at), content: s.content, count: s.count };
      case "epg_start":
        return { op: s.op, at: at(s.at), title: s.title };
      case "epg_stop":
        return { op: s.op, at: at(s.at) };
      case "show":
        return { op: s.op, at: at(s.at), until: at(s.until), candidates: s.candidates, fallback: s.fallback };
    }
  });
}
