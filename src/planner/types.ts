import type { FeedConfig } from "@/config/schema";
import type { ShowGuide, ShowRun } from "./shows";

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
  /** The slot: planned start and end. An early end never moves `end` (see liveEnd). */
  start: number;
  end: number;
  /**
   * When the broadcast really ended, if before `end` (live-end watch). The slot
   * keeps its end: the rest of it is post-game, then the day goes on as planned,
   * so the guide published before the end stays right (a TV network fills the
   * rest of an event's window the same way).
   */
  liveEnd: number | null;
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
  | { op: "epg_stop"; at: number }
  /**
   * A custom show the renderer runs inside ErsatzTV (rundown, ad breaks,
   * ending), as one guide entry, ending at `until`. The first candidate whose
   * pools have items airs (poolHasItems); none: `fallback`, whole items.
   */
  | { op: "show"; at: number; until: number; candidates: ShowRun[]; fallback: string };

/** For the timeline: a stretch of the channel, with what it is. */
export type SegmentKind = "live" | "postgame" | "recap" | "show" | "daypart" | "filler" | "gap";
export type Segment = {
  kind: SegmentKind;
  start: number;
  end: number;
  label: string;
  content: string;
  /** Length unknown until ErsatzTV plays it (one item of a pool): the end is an estimate. */
  estimated?: boolean;
  /** A custom show: its guide texts (the XMLTV rewrite adds them to its programme). */
  guide?: ShowGuide;
  block?: Block;
};
