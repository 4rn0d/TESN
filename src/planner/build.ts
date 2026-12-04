import { WEEKDAYS, type AnchoredShowConfig, type ChannelConfig, type DaypartConfig } from "@/config/schema";
import { allocate } from "./allocate";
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
const RECAP = "RECAP";
const RECAP_TITLE = "VCT Recap";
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
  const recap = (end: number) =>
    segment("recap", RECAP_TITLE, RECAP, () => {
      steps.push({ op: "epg_start", at: now, title: RECAP_TITLE });
      padClean(RECAP, end, RECAP_FALLBACK[role], RECAP_TITLE);
      steps.push({ op: "epg_stop", at: now });
    });
  const show = (s: AnchoredShowConfig) => segment("show", s.pool, s.pool, () => count(s.pool), { estimated: true });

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

  // rebuilt right after a broadcast ended early (live-end watch): its recap first
  if (role === "vct") {
    const recent = placements.find((p) => p.block.endedEarly && p.end <= now && now < p.end + recapMinutes * MIN);
    if (recent) afterLiveVct(recent, recent.end + recapMinutes * MIN);
  } else if (!placementAt(now)) {
    const ended = placements.filter((p) => p.block.endedEarly && p.end <= now && now < p.end + recapMinutes * MIN);
    if (ended.length) afterLiveMain(Math.max(...placements.filter((p) => p.end <= now).map((p) => p.end)) + recapMinutes * MIN);
  }

  const handled = new Set<Placement>();
  for (let guard = 0; now < finish && guard < 2000; guard++) {
    // 1) live
    const p = placementAt(now);
    if (p && handled.has(p)) break; // still inside a block after filling it: stop, as the scripts do
    if (p) {
      handled.add(p);
      segment("live", p.title, p.block.key, () => pad(p.block.key, p.end, { fallback: FILLER, title: `LIVE · ${p.title}`, fill: liveFill(p.title) }), {
        block: p.block,
      });
      if (role === "vct") afterLiveVct(p);
      else afterLiveMain();
      continue;
    }

    // 2) anchored show at its time
    const due = ch.anchoredShows.find((s) => {
      const a = anchorOf(s, now);
      return a !== null && a <= now && now < a + ANCHOR_GRACE;
    });
    if (due) {
      show(due);
      continue;
    }

    // 3) day grid until the next boundary: daypart end, live start, show anchor
    const dp = daypartAt(now, ch.dayparts);
    let target = dp?.end ?? now + HOUR;
    const nb = nextStart(now);
    if (nb !== undefined && nb < target) target = nb;
    for (const s of ch.anchoredShows) {
      const a = anchorOf(s, now);
      if (a !== null && now < a && a < target) target = a;
    }
    if (dp) segment("daypart", dp.daypart.label, dp.daypart.pool, () => padClean(dp.daypart.pool, target, dp.daypart.fallback, null, gridFill));
    else segment("gap", "No daypart", FILLER, () => padClean(FILLER, target, FILLER, null, gridFill));
  }

  return { channel: ch, placements, steps, segments };
}
