import type { FeedConfig, Timing } from "@/config/schema";
import type { ResolvedEvent } from "@/events/classify";
import { ceil15, DAY, dayKey, floor15, MIN, parseVlrTimestamp, toWall } from "./time";
import type { Block, Game, Match, MatchDetails } from "./types";

/** 'https://www.twitch.tv/Valorant_Americas/' → 'twitch.tv/valorant_americas' (exact compare). */
export function channelId(url: string): string {
  let u = url.trim().toLowerCase();
  for (const p of ["https://", "http://"]) if (u.startsWith(p)) u = u.slice(p.length);
  for (const p of ["www.", "m."]) if (u.startsWith(p)) u = u.slice(p.length);
  u = u.split("?")[0].replace(/\/+$/, "");
  if (u.endsWith("/live")) u = u.slice(0, -5);
  return u.split("/").slice(0, 2).join("/");
}

/**
 * Index of the feed carrying a match: the first whose channels list one of its
 * streams, else a catch-all ("*") feed, else null (not official: never live).
 * No streams listed yet (TBD matchup) = unknown → the first feed (rule 10).
 */
export function feedFor(urls: string[], feeds: FeedConfig[]): number | null {
  if (urls.length === 0) return feeds.length ? 0 : null;
  const ids = new Set(urls.map(channelId));
  // official channels may be typed as ids (twitch.tv/x) or pasted as URLs: compare both normalized
  const i = feeds.findIndex((f) => f.channels.some((c) => c !== "*" && ids.has(channelId(c))));
  if (i >= 0) return i;
  const any = feeds.findIndex((f) => f.channels.includes("*"));
  return any >= 0 ? any : null;
}

/** An upper final is always a Bo3, whatever vlr's map slots say. */
const UPPER_FINAL = /\bupper\s+(bracket\s+)?final\b/i;

/**
 * Best-of: Bo3 for an upper final (always); else vlr's map slots; when unknown,
 * the scripts' rule: Bo5 for a "Final" series, else Bo3.
 */
export const bestOf = (m: Match, d: MatchDetails | undefined) =>
  UPPER_FINAL.test(m.series) ? 3 : d?.bo || (m.series.includes("Final") ? 5 : 3);

export type BlockInput = {
  /** Live events (classified), in priority order. */
  events: ResolvedEvent[];
  matches: Match[];
  details: Map<string, MatchDetails>;
  timing: Timing;
  tz: string;
  /** Wall times. Matches outside [now - 1 day, until + 1 day] are ignored. */
  now: number;
  until: number;
  /** Broadcasts that ended early: "title|YYYY-MM-DD" → ISO instant (live-end watch, P3). */
  liveEnds?: Record<string, string>;
};

/** One block per feed per local day (port of tesn_main_event.build_blocks). */
export function buildBlocks({ events, matches, details, timing, tz, now, until, liveEnds = {} }: BlockInput): Block[] {
  const blocks: Block[] = [];
  for (const ev of events) {
    if (!ev.live || ev.tier === null) continue;
    const feeds = ev.feeds;
    const perFeed = feeds.map(() => new Map<string, Game[]>());
    const allByDay = new Map<string, Game[]>();
    const own = matches
      .filter((m) => m.eventId === ev.vlrEventId)
      .sort((a, b) => (a.timestamp ?? "").localeCompare(b.timestamp ?? ""));
    for (const m of own) {
      const instant = m.timestamp ? parseVlrTimestamp(m.timestamp) : null;
      if (instant === null) continue;
      const start = toWall(instant, tz);
      if (start < now - DAY || start > until + DAY) continue;
      const d = details.get(m.id);
      const game: Game = { match: m, start, bo: bestOf(m, d), streamsKnown: !!d?.streams.length };
      const day = dayKey(start);
      allByDay.set(day, [...(allByDay.get(day) ?? []), game]);
      const fi = feedFor(d?.streams ?? [], feeds);
      // rule 11: only English feeds go live
      if (fi === null || feeds[fi].language !== "en") continue;
      perFeed[fi].set(day, [...(perFeed[fi].get(day) ?? []), game]);
    }
    feeds.forEach((feed, fi) => {
      for (const [day, games] of [...perFeed[fi]].sort(([a], [b]) => a.localeCompare(b))) {
        games.sort((a, b) => a.start - b.start);
        const last = games[games.length - 1];
        const start = floor15(games[0].start - timing.preshowMinutes * MIN);
        let end = ceil15(last.start + ((timing.boMinutes[String(last.bo)] ?? 150) + timing.overrunBufferMinutes) * MIN);
        const title = ev.title + feed.suffix;
        const ended = liveEnds[`${title}|${dayKey(start)}`];
        if (ended) end = Math.max(start, Math.min(end, toWall(Date.parse(ended), tz)));
        const mine = new Set(games.map((g) => g.match.id));
        blocks.push({
          key: feed.liveKey,
          title,
          eventId: ev.vlrEventId,
          feed,
          rank: [ev.tier!, ev.regionRank ?? 99, fi],
          start,
          end,
          endedEarly: !!ended,
          games,
          also: (allByDay.get(day) ?? []).filter((g) => !mine.has(g.match.id)).sort((a, b) => a.start - b.start),
        });
      }
    });
  }
  return blocks.sort((a, b) => a.start - b.start); // stable, like Python's sorted()
}
