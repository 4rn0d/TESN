import { DEFAULT_LIVE_SHOWS, DEFAULT_SHOWS } from "@/config/defaults";
import { TEAMS_PLACEHOLDER, type ChannelConfig, type GraphicsConfig, type LiveShowsConfig, type ShowConfig } from "@/config/schema";
import { DAY, dayKey, hhmm, parts } from "./time";

/**
 * Custom shows, planner side: which show airs (its conditions and `otherwise`
 * fallbacks), its texts (templates), and what the renderer gets to run it.
 *
 * A show that is just "one pool until the end" (one fill segment, no breaks,
 * ads or cut ending) compiles to the plain steps the planner always used, so
 * the built-in recap and post-game stay step for step what the scripts did.
 * Anything richer becomes one `show` step that the renderer runs inside
 * ErsatzTV (renderer/tesn_render.py, run_show).
 */

/** A match on a local day, team names and time only (never scores). */
export type DayMatch = { start: number; team1: string; team2: string; series: string };
/** Local day ("2026-12-04") → its matches (live events) and whether a live block airs that day. */
export type DayInfo = Map<string, { matches: DayMatch[]; live: boolean }>;

export type ShowsInput = { shows: ShowConfig[]; liveShows: LiveShowsConfig; graphics: GraphicsConfig[]; days: DayInfo };
export const defaultShowsInput = (): ShowsInput => ({ shows: DEFAULT_SHOWS, liveShows: DEFAULT_LIVE_SHOWS, graphics: [], days: new Map() });

/** What the renderer runs for one show. Pools are as declared (a {teams} pool: its day's copy). */
export type ShowRun = {
  key: string;
  title: string;
  segments: { pool: string; mode: ShowConfig["rundown"][number]["mode"]; n: number; fallback: string }[];
  breaks: { between: "items" | "segments"; minSeconds: number; maxSeconds: number } | null;
  ending: ShowConfig["ending"];
  bumper: string | null;
  /** poolHasItems: the renderer checks every segment's pool has an item, else tries the next candidate. */
  requireItems: boolean;
  graphics: { elements: string[]; variables: Record<string, string> } | null;
};

/** The guide text of a show airing, templates filled. */
export type ShowGuide = { title: string; desc: string; categories: string[] };

/** A {teams} pool's copy for one day, as the renderer declares it. */
export const dayPoolKey = (pool: string, day: string) => `${pool}@${day}`;

const TBD = /^(tbd|tba|-+)?$/i;
export function teamsOf(matches: DayMatch[]): string[] {
  return [...new Set(matches.flatMap((m) => [m.team1, m.team2]).map((t) => t.trim()).filter((t) => !TBD.test(t)))];
}

/** {teams} in a pool query: `title:"Sentinels" OR title:"Cloud9"`. */
export const teamsQuery = (teams: string[]) => teams.map((t) => `title:"${t.replace(/"/g, "")}"`).join(" OR ");

/** Pools of a channel (resolved: see resolveChannel) whose query has {teams}: declared per day, usable in shows only. */
export const templatedPools = (ch: Pick<ChannelConfig, "pools">) =>
  new Set(ch.pools.flatMap((p) => (typeof p !== "string" && p.query.includes(TEAMS_PLACEHOLDER) ? [p.key] : [])));

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (wall: number) => {
  const p = parts(wall);
  return `${DAY_NAMES[p.dow]} ${MONTHS[p.mo - 1]} ${p.d}`;
};
const matchList = (ms: DayMatch[]) =>
  [...ms].sort((a, b) => a.start - b.start).map((m) => `${hhmm(m.start)} ${m.team1} vs ${m.team2}`).join(" · ");

/** Replaces {name} with vars[name]; unknown names stay as written. */
export const fillTemplate = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (all, k: string) => (k in vars ? vars[k] : all));

export type ShowCall = {
  /** Wall time the show starts. */
  at: number;
  /** The placement's pool when a segment's pool runs out. */
  fallback: string;
  /** The live block's title, for {block} (around live blocks). */
  block?: string;
};

export type ResolvedShow = {
  /** The show that airs (the first whose conditions hold), then the runtime fallbacks. */
  shows: ShowConfig[];
  runs: ShowRun[];
  guide: ShowGuide;
  /** One fill segment, no breaks, ads/cut ending, no runtime check: plain steps will do. */
  simple: boolean;
};

/**
 * The show `key` airing at `call.at` on a channel: follows `otherwise` while
 * a planner-side condition fails (matchesToday/Yesterday, liveToday, a {teams}
 * pool with no teams that day). poolHasItems can only be checked by the
 * renderer: such a show and the ones after it (up to one that needs no check)
 * all go along as candidates. null: nothing can air (the caller falls back).
 */
export function resolveShow(key: string, call: ShowCall, input: ShowsInput, ch: Pick<ChannelConfig, "pools">): ResolvedShow | null {
  const byKey = new Map(input.shows.map((s) => [s.key, s]));
  const today = dayKey(call.at);
  const yesterday = dayKey(call.at - DAY);
  const info = (d: string) => input.days.get(d) ?? { matches: [], live: false };
  const teams = teamsOf(info(today).matches);
  const templated = templatedPools(ch);

  const holds = (s: ShowConfig) => {
    const usesTeams = s.rundown.some((seg) => templated.has(seg.pool));
    if (usesTeams && !teams.length) return false;
    switch (s.when) {
      case "matchesToday":
        return info(today).matches.length > 0;
      case "matchesYesterday":
        return info(yesterday).matches.length > 0;
      case "liveToday":
        return info(today).live;
      default:
        return true; // always; poolHasItems: the renderer decides
    }
  };

  const chosen: ShowConfig[] = [];
  const seen = new Set<string>();
  for (let s = byKey.get(key); s && !seen.has(s.key); s = s.otherwise ? byKey.get(s.otherwise) : undefined) {
    seen.add(s.key);
    if (!holds(s)) continue;
    chosen.push(s);
    if (s.when !== "poolHasItems") break;
  }
  if (!chosen.length) return null;

  const vars: Record<string, string> = {
    date: dateLabel(call.at),
    teams: teams.join(", "),
    matches: matchList(info(today).matches),
    matchesYesterday: matchList(info(yesterday).matches),
    ...(call.block !== undefined ? { block: call.block } : {}),
  };
  const pool = (p: string) => (templated.has(p) ? dayPoolKey(p, today) : p);
  const presets = new Map(input.graphics.map((g) => [g.name, g]));
  const runs = chosen.map((s): ShowRun => {
    const g = s.graphics ? presets.get(s.graphics) : undefined;
    return {
      key: s.key,
      title: fillTemplate(s.title, vars),
      segments: s.rundown.map((seg) => ({ pool: pool(seg.pool), mode: seg.mode, n: seg.n, fallback: seg.fallback ?? call.fallback })),
      breaks: s.breaks.between === "none" ? null : { between: s.breaks.between, minSeconds: s.breaks.minSeconds, maxSeconds: s.breaks.maxSeconds },
      ending: s.ending,
      bumper: s.ending === "bumper" && s.bumperPool ? pool(s.bumperPool) : null,
      requireItems: s.when === "poolHasItems",
      graphics: g
        ? { elements: g.elements, variables: Object.fromEntries(Object.entries(g.variables).map(([k, v]) => [k, fillTemplate(v, vars)])) }
        : null,
    };
  });
  const first = chosen[0];
  const simple =
    runs.length === 1 &&
    first.rundown.length === 1 &&
    first.rundown[0].mode === "fill" &&
    first.breaks.between === "none" &&
    (first.ending === "ads" || first.ending === "cut") &&
    !runs[0].graphics;
  return {
    shows: chosen,
    runs,
    guide: { title: runs[0].title, desc: fillTemplate(first.description, vars), categories: first.categories },
    simple,
  };
}

/** Teams and live days the shows' conditions and templates read, from the plan's matches and blocks. */
export function dayInfo(matches: DayMatch[], liveDays: string[]): DayInfo {
  const out: DayInfo = new Map();
  const get = (d: string) => {
    let v = out.get(d);
    if (!v) out.set(d, (v = { matches: [], live: false }));
    return v;
  };
  for (const m of matches) get(dayKey(m.start)).matches.push(m);
  for (const d of liveDays) get(d).live = true;
  return out;
}
