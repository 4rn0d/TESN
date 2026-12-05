import { WEEKDAYS, type AnchoredShowConfig, type ChannelConfig, type DaypartConfig } from "@/config/schema";
import { allocate } from "./allocate";
import { defaultShowsInput, resolveShow, type ShowCall, type ShowsInput } from "./shows";
import { atTime, DAY, HOUR, midnight, MIN, parts } from "./time";
import type { Block, Placement, Segment, SegmentKind, Step } from "./types";

/**
 * How long things take in the simulation. ErsatzTV decides the real lengths
 * (it knows the items); the plan only needs the decisions, and the timeline an
 * estimate. The same model runs the Python scripts in the P2 gate, so both
 * sides see the same clock.
 *   - pad, trim:        lands exactly on `until`
 *   - pad, whole items: stops `wholeItemGapSeconds` short (the FILLER step closes it)
 *   - count:            one item of `countMinutes`
 */
export type SimModel = { countMinutes: number; wholeItemGapSeconds: number };
export const DEFAULT_SIM: SimModel = { countMinutes: 60, wholeItemGapSeconds: 60 };

// Pools and titles the scripts hardcode. FILLER = short clips that close gaps exactly.
const FILLER = "FILLER";
/**
 * Fills the rest of a slot whose broadcast ended early. Its own key, so it has
 * its own place in ErsatzTV's history: drawing from it never changes what the
 * other pools air after the slot (the renderer declares it last; by default the
 * RECAP query, see contentFor).
 */
export const POSTGAME = "POSTGAME";
/** Recap pool fallback, per role (tesn_vct_main: SHOWS, tesn_main_event: OVERNIGHT). */
const RECAP_FALLBACK: Record<ChannelConfig["role"], string> = { vct: "SHOWS", main_event: "OVERNIGHT" };
/** An anchored show still starts if the clock reaches it up to this late (scripts: 30 min). */
const ANCHOR_GRACE = 30 * MIN;

export type ChannelPlan = {
  channel: ChannelConfig;
  /** Live stretches this channel airs (Main Event: allocated, with "(continued)"). */
  placements: Placement[];
  steps: Step[];
  segments: Segment[];
};

export type BuildInput = {
  channel: ChannelConfig;
  /** Every block of the network, sorted by start. */
  blocks: Block[];
  /** Live keys of the VCT channel (the Main Event avoids them). */
  vctKeys: Set<string>;
  recapMinutes: number;
  /** Wall times: build from `now` until `finish`. */
  now: number;
  finish: number;
  sim?: SimModel;
  /** Custom shows, the live shows (recap, post-game, pre-game) and what their conditions read. */
  shows?: ShowsInput;
};

/** The day grid entry at `t`, and where it ends (port of daypart_at). */
function daypartAt(t: number, dayparts: DaypartConfig[]) {
  const dayStart = dayparts.length ? Math.min(...dayparts.map((d) => d.start)) : 6;
  const { h } = parts(t);
  const early = h < dayStart; // after midnight: still the previous day's grid
  const hour = h + (early ? 24 : 0);
  const d = dayparts.find((x) => x.start <= hour && hour < x.end);
  if (!d) return null;
  return { daypart: d, end: midnight(t) - (early ? DAY : 0) + d.end * HOUR };
}

/** The show's time on `t`'s day, or null when it doesn't air that day (weekly shows). */
const anchorOf = (show: AnchoredShowConfig, t: number): number | null => {
  const days = show.days ?? [];
  if (days.length && !days.includes(WEEKDAYS[parts(t).dow])) return null;
  const [hh, mm] = show.time.split(":").map(Number);
  return atTime(t, hh, mm);
};

/**
 * Port of the scripts' _build loop, for one channel: live blocks, the recap
 * after them, anchored shows (moved after the live block that covers them),
 * and the day grid in between. Produces the steps the renderer replays.
 */
export function buildChannel(input: BuildInput): ChannelPlan {
  const { channel: ch, recapMinutes, finish } = input;
  const sim = input.sim ?? DEFAULT_SIM;
  const showsIn = input.shows ?? defaultShowsInput();
  const showKeys = new Set(showsIn.shows.map((s) => s.key));
  const showByKey = new Map(showsIn.shows.map((s) => [s.key, s]));
  const role = ch.role;
  const keys = new Set(ch.liveKeys);
  const mine = input.blocks.filter((b) => keys.has(b.key));
  const placements: Placement[] =
    role === "main_event" ? allocate(mine, input.vctKeys) : mine.map((b) => ({ start: b.start, end: b.end, block: b, title: b.title }));

  let now = input.now;
  const steps: Step[] = [];
  const segments: Segment[] = [];

  // ---- the fake ErsatzTV clock (see SimModel) ----
  type Fill = { pools: string[]; title: string | null };
  const pad = (content: string, until: number, o: { fallback?: string; title?: string | null; trim?: boolean; fill?: Fill } = {}) => {
    const trim = o.trim ?? true;
    steps.push({
      op: "pad",
      at: now,
      content,
      until,
      fallback: o.fallback ?? FILLER,
      trim,
      stopBeforeEnd: true,
      title: o.title ?? null,
      ...(o.fill ? { fill: o.fill } : {}),
    });
    if (now < until) now = trim ? until : Math.max(now, until - sim.wholeItemGapSeconds * 1000);
  };
  /** Whole items, then short clips trimmed to land exactly on `when`. */
  const padClean = (content: string, when: number, fallback: string, title: string | null = null, fill?: Fill) => {
    pad(content, when, { fallback, title, trim: false });
    if (now < when - 1000) pad(FILLER, when, { fallback: FILLER, trim: true, fill });
  };
  // the scripts' fill_to safety nets: the grid's pools, then short clips
  const gridPools = [...new Set(ch.dayparts.map((d) => d.pool))];
  const liveFill = (title: string): Fill => ({ pools: [FILLER, ...gridPools.filter((p) => p !== FILLER)], title: `LIVE · ${title} (relay missing)` });
  const gridFill: Fill = { pools: [...gridPools.filter((p) => p !== FILLER), FILLER], title: null };
  const count = (content: string) => {
    steps.push({ op: "count", at: now, content, count: 1 });
    now += sim.countMinutes * MIN;
  };
  const segment = (kind: SegmentKind, label: string, content: string, run: () => void, extra: Partial<Segment> = {}) => {
    const start = now;
    run();
    if (now > start) segments.push({ kind, start, end: now, label, content, ...extra });
  };

  // ---- shared pieces ----
  const placementAt = (t: number) => placements.find((p) => p.start <= t && t < p.end);
  const nextStart = (t: number) => placements.find((p) => p.start > t)?.start;
  /**
   * Airs show `key` from now until `end` (see shows.ts). A simple show is the
   * plain steps the planner always used: its guide group, its pool's whole
   * items then FILLER ("ads" ending) or its pool cut at the end ("cut").
   * Anything else is one `show` step for the renderer. false: no show could
   * air (conditions), nothing was added.
   */
  const airShow = (key: string, end: number, kind: SegmentKind, call: Omit<ShowCall, "at">, o: { fill?: Fill; label?: string; block?: Block } = {}) => {
    const r = resolveShow(key, { ...call, at: now }, showsIn, ch);
    if (!r || end <= now) return false;
    const run = r.runs[0];
    const content = r.simple ? run.segments[0].pool : r.shows[0].key;
    const overrun = r.shows.some((s) => s.ending === "overrun");
    segment(
      kind,
      o.label ?? r.guide.title,
      content,
      () => {
        if (!r.simple) {
          steps.push({ op: "show", at: now, until: end, candidates: r.runs, fallback: call.fallback });
          now = end;
          return;
        }
        const seg = run.segments[0];
        steps.push({ op: "epg_start", at: now, title: run.title });
        if (run.ending === "cut") pad(seg.pool, end, { fallback: seg.fallback, trim: true, fill: o.fill });
        else padClean(seg.pool, end, seg.fallback, run.title, o.fill);
        steps.push({ op: "epg_stop", at: now });
      },
      { ...(o.block ? { block: o.block } : {}), ...(overrun ? { estimated: true } : {}), ...(r.simple && !r.guide.desc && !r.guide.categories.length ? {} : { guide: r.guide }) },
    );
    return true;
  };
  /** The day grid's fallback pool at `t` (a show's pool running out), else FILLER. */
  const gridFallback = (t: number) => daypartAt(t, ch.dayparts)?.daypart.fallback ?? FILLER;

  const recap = (end: number) => {
    if (showsIn.liveShows.recap) airShow(showsIn.liveShows.recap, end, "recap", { fallback: RECAP_FALLBACK[role] });
  };
  /**
   * The rest of a slot after an early end, under the block's own guide title:
   * the guide published before the end stays right, and every pool but
   * POSTGAME (and the FILLER breaks) is where it would have been at the slot's end.
   */
  const postgame = (p: Placement) => {
    const fill: Fill = { pools: [RECAP_FALLBACK[role], ...gridPools], title: null };
    const aired = airShow(showsIn.liveShows.postgame, p.end, "postgame", { fallback: RECAP_FALLBACK[role], block: p.title }, {
      fill,
      label: `${p.title} · post-game`,
      block: p.block,
    });
    // its show can't air: still the block's slot, so it stays the block's guide entry
    if (!aired)
      segment("postgame", `${p.title} · post-game`, POSTGAME, () => pad(POSTGAME, p.end, { fallback: RECAP_FALLBACK[role], trim: true, title: `LIVE · ${p.title}`, fill }), {
        block: p.block,
      });
  };
  /** Anchored at a time: a pool's next item, or a show for its length (never into the next live block). */
  const show = (s: AnchoredShowConfig) => {
    const def = showByKey.get(s.pool);
    if (!def) return segment("show", s.pool, s.pool, () => count(s.pool), { estimated: true });
    let end = now + def.minutes * MIN;
    const nb = nextStart(now);
    if (nb !== undefined && nb < end) end = nb;
    airShow(s.pool, end, "show", { fallback: gridFallback(now) });
  };

  /** VCT (tesn_vct_main.after_live): recap until the next block, then shows its block displaced. */
  const afterLiveVct = (p: Placement, recapEnd = now + recapMinutes * MIN) => {
    const nb = nextStart(now);
    if (nb !== undefined && nb < recapEnd) recapEnd = nb;
    if (recapEnd - now >= MIN) recap(recapEnd);
    for (const s of ch.anchoredShows) {
      const anchor = anchorOf(s, p.start);
      if (anchor !== null && s.slidesAfterLive && p.start <= anchor && anchor < p.end && now >= p.end) show(s);
    }
  };
  /** Main Event (tesn_main_event.recap): only when live coverage actually stops here. */
  const afterLiveMain = (recapEnd?: number) => {
    const nxt = nextStart(now - 1000);
    if (nxt !== undefined && nxt <= now + MIN) return;
    let end = recapEnd ?? now + recapMinutes * MIN;
    if (nxt !== undefined && nxt < end) end = nxt;
    if (end - now < MIN) return;
    recap(end);
  };

  const handled = new Set<Placement>();
  /** Anchors already dealt with (aired, or their show couldn't air), and pre-game slots. */
  const doneAnchors = new Set<string>();
  const anchorId = (s: AnchoredShowConfig, a: number) => `${s.pool}@${s.time}@${a}`;
  /** Where a live block's pre-game show starts, or null (none set, a "(continued)" or back-to-back block). */
  const pregameStart = (p: Placement | undefined) => {
    const ls = showsIn.liveShows;
    if (!p || !ls.pregame || p.title.endsWith("(continued)")) return null;
    if (placements.some((q) => q !== p && q.end === p.start)) return null;
    return p.start - ls.pregameMinutes * MIN;
  };
  for (let guard = 0; now < finish && guard < 2000; guard++) {
    // 1) live
    const p = placementAt(now);
    if (p && handled.has(p)) break; // still inside a block after filling it: stop, as the scripts do
    if (p) {
      handled.add(p);
      // ended early (live-end watch): live until then, post-game for the rest of the slot
      const cut = p.block.liveEnd === null ? p.end : Math.min(p.end, Math.max(p.start, p.block.liveEnd));
      if (cut > p.start)
        segment("live", p.title, p.block.key, () => pad(p.block.key, cut, { fallback: FILLER, title: `LIVE · ${p.title}`, fill: liveFill(p.title) }), {
          block: p.block,
        });
      if (cut < p.end) postgame(p);
      if (role === "vct") afterLiveVct(p);
      else afterLiveMain();
      continue;
    }

    // 2) pre-game show, ending at the live block's start
    const upcoming = placements.find((q) => q.start > now);
    const pg = pregameStart(upcoming);
    if (upcoming && pg !== null && pg <= now && !doneAnchors.has(`pregame@${upcoming.start}`)) {
      doneAnchors.add(`pregame@${upcoming.start}`);
      airShow(showsIn.liveShows.pregame!, upcoming.start, "show", { fallback: gridFallback(now), block: upcoming.title });
      continue;
    }

    // 3) anchored show at its time
    const due = ch.anchoredShows.find((s) => {
      const a = anchorOf(s, now);
      return a !== null && a <= now && now < a + ANCHOR_GRACE && !doneAnchors.has(anchorId(s, a));
    });
    if (due) {
      doneAnchors.add(anchorId(due, anchorOf(due, now)!));
      show(due);
      continue;
    }

    // 4) day grid until the next boundary: daypart end, live start (or its pre-game), show anchor
    const dp = daypartAt(now, ch.dayparts);
    let target = dp?.end ?? now + HOUR;
    const nb = nextStart(now);
    if (nb !== undefined && nb < target) target = nb;
    if (pg !== null && now < pg && pg < target) target = pg;
    for (const s of ch.anchoredShows) {
      const a = anchorOf(s, now);
      if (a !== null && now < a && a < target) target = a;
    }
    if (dp && showKeys.has(dp.daypart.pool)) {
      // a daypart that airs a show; it can't air (conditions): the daypart's fallback pool
      const aired = airShow(dp.daypart.pool, target, "show", { fallback: dp.daypart.fallback }, { fill: gridFill });
      if (!aired) segment("daypart", dp.daypart.label, dp.daypart.fallback, () => padClean(dp.daypart.fallback, target, dp.daypart.fallback, null, gridFill));
    } else if (dp) segment("daypart", dp.daypart.label, dp.daypart.pool, () => padClean(dp.daypart.pool, target, dp.daypart.fallback, null, gridFill));
    else segment("gap", "No daypart", FILLER, () => padClean(FILLER, target, FILLER, null, gridFill));
  }

  return { channel: ch, placements, steps, segments };
}
