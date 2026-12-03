import type { FeedConfig } from "@/config/schema";

/** A match as vlrggapi lists it (/v2/events/matches). Scores are never kept. */
export type Match = {
  id: string;
  eventId: number;
  /** "YYYY-MM-DD HH:MM:SS" in UTC, as vlrggapi gives it; null = no time yet. */
  timestamp: string | null;
  series: string;
  team1: string;
  team2: string;
  status: string;
};

/** From the light details call: stream URLs and best-of (null = unknown). */
export type MatchDetails = { streams: string[]; bo: number | null };

export type Game = { match: Match; start: number; bo: number; streamsKnown: boolean };

/** One live block: one feed of one event on one local day (plan §5 rule 1). Times are wall times. */
export type Block = {
  key: string;
  title: string;
  eventId: number;
  feed: FeedConfig;
  /** [tier, region rank, feed index]: lower first. */
  rank: [number, number, number];
  start: number;
  end: number;
  endedEarly: boolean;
  games: Game[];
  /** Same day, same event, not on this feed (EPG "Also today"). */
  also: Game[];
};

/** A stretch of a live block on the Main Event channel; "(continued)" when it resumes. */
export type Placement = { start: number; end: number; block: Block; title: string };

/**
 * What the ErsatzTV renderer will replay, in order (plan "ErsatzTV bridge").
 * `at` is the simulated clock before the step, an estimate for the timeline.
 */
export type Step =
  | {
      op: "pad";
      at: number;
      content: string;
      until: number;
      fallback: string;
      trim: boolean;
      stopBeforeEnd: boolean;
      title: string | null;
      /**
       * Pools to try in turn when ErsatzTV's real clock is still short of
       * `until` after this pad (relay missing, empty pool): the scripts'
       * fill_to. Never happens on the simulated clock, so the P2 gate ignores it.
       */
      fill?: { pools: string[]; title: string | null };
    }
  | { op: "count"; at: number; content: string; count: number }
  | { op: "epg_start"; at: number; title: string }
  | { op: "epg_stop"; at: number };

/** For the timeline: a stretch of the channel, with what it is. */
export type SegmentKind = "live" | "recap" | "show" | "daypart" | "filler" | "gap";
export type Segment = {
  kind: SegmentKind;
  start: number;
  end: number;
  label: string;
  content: string;
  /** Length unknown until ErsatzTV plays it (one item of a pool): the end is an estimate. */
  estimated?: boolean;
  block?: Block;
};
