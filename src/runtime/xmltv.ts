import type { NetworkPlan } from "@/planner/plan";
import { hhmm, MIN, toWall } from "@/planner/time";
import type { Game, Placement } from "@/planner/types";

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

const gameLine = (g: Game) => `${hhmm(g.start)} ${g.match.team1} vs ${g.match.team2} (Bo${g.bo}${g.match.series ? `, ${g.match.series}` : ""})`;

export function liveDetails(p: Placement) {
  const b = p.block;
  let desc = b.games.map(gameLine).join("\n");
  if (b.also.length) desc += `\nAlso today (not broadcast here): ${b.also.map(gameLine).join(" · ")}`;
  return {
    title: p.title,
    subtitle: b.games.map((g) => `${g.match.team1} vs ${g.match.team2}`).join(" · "),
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

export type XmltvResult = { xml: string; live: number; enriched: number; shows: number; channels: Record<string, string> };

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
/** A show's programme may start a little off its planned time (ErsatzTV's real clock). */
const SHOW_MATCH_MS = 30 * MIN;

export function rewriteXmltv(xml: string, plan: NetworkPlan): XmltvResult {
  const ids = channelIds(
    xml,
    plan.channels.map((c) => c.channel.number),
  );
  let live = 0;
  let enriched = 0;
  let shows = 0;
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
      if (!seg?.guide || (!seg.guide.desc && !seg.guide.categories.length)) return whole;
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
  return { xml: out, live, enriched, shows, channels: Object.fromEntries(ids) };
}
