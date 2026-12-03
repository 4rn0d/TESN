import type { ConfigDoc } from "@/config/schema";
import type { ResolvedEvent } from "@/events/classify";
import { buildBlocks } from "./blocks";
import { buildChannel, type ChannelPlan, type SimModel } from "./build";
import { DAY, isoUtc, toInstant, toWall } from "./time";
import type { Block, Match, MatchDetails, Step } from "./types";

export type NetworkPlan = {
  tz: string;
  /** Wall times of the planned window. */
  from: number;
  to: number;
  blocks: Block[];
  channels: ChannelPlan[];
};

export type PlanInput = {
  doc: Pick<ConfigDoc, "settings" | "timing" | "channels">;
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
  const channels = doc.channels.map((channel) =>
    buildChannel({ channel, blocks, vctKeys, recapMinutes: doc.timing.recapMinutes, now: from, finish: to, sim }),
  );
  return { tz, from, to, blocks, channels };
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
    }
  });
}
