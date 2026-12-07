import type { NetworkPlan } from "@/planner/plan";
import { clock12, MIN, toWall } from "@/planner/time";
import { gameLine, matchup } from "@/planner/describe";
import type { Game, Placement } from "@/planner/types";
import { EMPTY_INDEX, titleKey, type VideoIndex, type VideoInfo } from "./video-index";

/**
 * EPG service (plan module 5, replaces the tesn-epg stack): ErsatzTV's XMLTV
 * with TESN's live programmes made readable. For each "LIVE · …" programme on
 * a TESN channel: the prefix goes, the planned block gives the title, the
 * match-ups (sub-title) and the match list (desc), and it is flagged live.
 * Spoiler rule: team names, times, best-of and stage only. Never scores.
 */

const PREFIX = "LIVE · ";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const unesc = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** XMLTV time "20261203170000 -0500" → instant (ms). */
export function parseXmltvTime(v: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-])(\d{2})(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, sign, oh, om] = m;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0));
  const off = (sign === "-" ? -1 : 1) * (+oh * 60 + +om) * MIN;
  return wall - off;
}

/** ErsatzTV channel id → TESN channel number, from the id or a display-name ("101", "101 TESN VCT", "101.ersatztv"). */
export function channelIds(xml: string, numbers: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of xml.matchAll(/<channel\b[^>]*\bid="([^"]*)"[^>]*>([\s\S]*?)<\/channel>/g)) {
    const id = unesc(m[1]);
    const names = [...m[2].matchAll(/<display-name\b[^>]*>([\s\S]*?)<\/display-name>/g)].map((n) => unesc(n[1]).trim());
    const n = numbers.find(
      (num) => id === num || id.startsWith(`${num}.`) || names.some((x) => x === num || x.startsWith(`${num} `)),
    );
    if (n) out.set(id, n);
  }
  return out;
}

/** Guide text of a live programme: one line per match (time, teams, best-of, stage). */
export function liveDetails(p: Placement) {
  const b = p.block;
  const line = (g: Game) => `${clock12(g.start)} ${gameLine(g)}`;
  let desc = b.games.map(line).join("\n");
  if (b.also.length) desc += `\nAlso today, not broadcast here:\n${b.also.map(line).join("\n")}`;
  return {
    title: p.title,
    subtitle: b.games.map(matchup).join(" · "),
    desc,
  };
}

// ErsatzTV's XMLTV writes each emoji as U+FFFD (the "?" in a diamond): the
// emoji is already lost by then, so the marks go, with the space they leave.
const REPLACEMENT = String.fromCharCode(0xfffd);
const TEXT_WITH_MARK = new RegExp(`>([^<]*${REPLACEMENT}[^<]*)<`, "g");
const MARKS = new RegExp(` *${REPLACEMENT}+ *`, "g");

export function dropReplacementChars(xml: string): string {
  if (!xml.includes(REPLACEMENT)) return xml;
  return xml.replace(TEXT_WITH_MARK, (_, text: string) => `>${text.replace(MARKS, " ").replace(/ {2,}/g, " ").trim()}<`);
}

export type XmltvResult = { xml: string; live: number; enriched: number; shows: number; episodes: number; channels: Record<string, string> };

/** A custom show's programme gets the show's description and categories (titles stay ErsatzTV's). */
function showDetails(inner: string, guide: { desc: string; categories: string[] }) {
  const rest = inner
    .replace(/<desc\b[^>]*>[\s\S]*?<\/desc>\s*/g, guide.desc ? "" : "$&")
    .replace(/<category\b[^>]*>[\s\S]*?<\/category>\s*/g, guide.categories.length ? "" : "$&")
    .trim();
  const t = /<title\b[^>]*>[\s\S]*?<\/title>/.exec(rest);
  const head = t ? rest.slice(0, t.index + t[0].length) : "";
  const tail = t ? rest.slice(t.index + t[0].length).trim() : rest;
  return [
    head,
    guide.desc && `<desc lang="en">${esc(guide.desc)}</desc>`,
    ...guide.categories.map((c) => `<category lang="en">${esc(c)}</category>`),
    tail,
  ].filter(Boolean);
}
// XMLTV order: <episode-num> goes before these (and after everything else ErsatzTV writes)
const AFTER_EPISODE_NUM = /<(?:video|audio|previously-shown|premiere|last-chance|new|subtitles|rating|star-rating|review|image)\b/;

/**
 * A downloaded video (src/runtime/video-index.ts): its channel as the title, the
 * video's own title as the episode, numbered within its channel, with its upload date.
 */
function episodeDetails(inner: string, v: VideoInfo) {
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>\s*/.exec(inner)!;
  const head = inner.slice(0, t.index).trim();
  let tail = inner.slice(t.index + t[0].length).trim();
  const nums = [
    // xmltv_ns is zero-based "season.episode.part": no season, episode N
    v.episode !== null && `<episode-num system="xmltv_ns">.${v.episode - 1}.</episode-num>`,
    v.episode !== null && `<episode-num system="onscreen">E${v.episode}</episode-num>`,
    v.aired && `<episode-num system="original-air-date">${v.aired}</episode-num>`,
  ].filter(Boolean);
  if (nums.length) {
    const num = nums.join("\n    ");
    const at = AFTER_EPISODE_NUM.exec(tail);
    tail = at ? `${tail.slice(0, at.index)}${num}\n    ${tail.slice(at.index)}` : `${tail}\n    ${num}`;
  }
  return [head, `<title lang="en">${esc(v.show)}</title>`, `<sub-title lang="en">${t[1].trim()}</sub-title>`, tail.trim()].filter(Boolean);
}

/** A show's programme may start a little off its planned time (ErsatzTV's real clock). */
const SHOW_MATCH_MS = 30 * MIN;

export function rewriteXmltv(xml: string, plan: NetworkPlan, videos: VideoIndex = EMPTY_INDEX): XmltvResult {
  const ids = channelIds(
    xml,
    plan.channels.map((c) => c.channel.number),
  );
  let live = 0;
  let enriched = 0;
  let shows = 0;
  let episodes = 0;
  xml = dropReplacementChars(xml);
  const out = xml.replace(/<programme\b([^>]*)>([\s\S]*?)<\/programme>/g, (whole, attrs: string, inner: string) => {
    const t = /<title\b([^>]*)>([\s\S]*?)<\/title>/.exec(inner);
    if (!t) return whole;
    const title = unesc(t[2]).trim();
    if (!title.startsWith(PREFIX)) {
      // a custom show: its description and categories, from the plan
      const ch = ids.get(unesc(/\bchannel="([^"]*)"/.exec(attrs)?.[1] ?? ""));
      const st = parseXmltvTime(/\bstart="([^"]*)"/.exec(attrs)?.[1] ?? "");
      const plan_ = ch ? plan.channels.find((c) => c.channel.number === ch) : undefined;
      const w = st !== null ? toWall(st, plan.tz) : null;
      const seg = plan_ && w !== null ? plan_.segments.find((s) => s.guide && s.guide.title === title && Math.abs(s.start - w) <= SHOW_MATCH_MS) : undefined;
      if (!seg?.guide || (!seg.guide.desc && !seg.guide.categories.length)) {
        // a downloaded video on a TESN channel: an episode of its channel's show
        const v = ch && !/<sub-title\b/.test(inner) ? videos.byTitle.get(titleKey(title)) : undefined;
        if (!v) return whole;
        episodes++;
        return `<programme${attrs}>\n    ${episodeDetails(inner, v).join("\n    ")}\n  </programme>`;
      }
      shows++;
      return `<programme${attrs}>\n    ${showDetails(inner, seg.guide).join("\n    ")}\n  </programme>`;
    }
    live++;
    const channel = ids.get(unesc(/\bchannel="([^"]*)"/.exec(attrs)?.[1] ?? ""));
    const start = parseXmltvTime(/\bstart="([^"]*)"/.exec(attrs)?.[1] ?? "");
    const cp = channel ? plan.channels.find((c) => c.channel.number === channel) : undefined;
    const at = start !== null ? toWall(start, plan.tz) + MIN : null;
    const p = cp && at !== null ? cp.placements.find((x) => x.start <= at && at < x.end) : undefined;

    const d = p ? liveDetails(p) : { title: title.slice(PREFIX.length), subtitle: "", desc: "" };
    if (p) enriched++;
    // everything ErsatzTV wrote except what is replaced here, in XMLTV order
    const rest = inner
      .replace(/<title\b[^>]*>[\s\S]*?<\/title>\s*/g, "")
      .replace(/<sub-title\b[^>]*>[\s\S]*?<\/sub-title>\s*/g, "")
      .replace(/<desc\b[^>]*>[\s\S]*?<\/desc>\s*/g, "")
      .replace(/<category\b[^>]*>[\s\S]*?<\/category>\s*/g, "")
      .replace(/<live\s*\/>\s*/g, "")
      .trim();
    const parts = [
      `<title lang="en">${esc(d.title)}</title>`,
      d.subtitle && `<sub-title lang="en">${esc(d.subtitle)}</sub-title>`,
      d.desc && `<desc lang="en">${esc(d.desc)}</desc>`,
      `<category lang="en">Sports</category>`,
      `<category lang="en">Esports</category>`,
      rest,
      `<live />`,
    ].filter(Boolean);
    return `<programme${attrs}>\n    ${parts.join("\n    ")}\n  </programme>`;
  });
  return { xml: out, live, enriched, shows, episodes, channels: Object.fromEntries(ids) };
}
