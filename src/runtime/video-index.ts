import fs from "node:fs/promises";
import path from "node:path";

/**
 * Downloaded videos as episodes in the guide (README → Guide). A YouTube
 * downloader such as Youtarr writes each video as a standalone movie with an
 * .nfo beside it: its title, the channel (<studio>) and the upload date. ErsatzTV
 * then guides it as a one-off programme. This reads those .nfo files so the
 * guide can show the channel as the show and the video as its episode.
 */
/** `episode`: its place among the channel's downloaded videos by upload date (1 = oldest); null without a date. */
export type VideoInfo = { show: string; title: string; aired: string | null; episode: number | null };
export type VideoIndex = { byTitle: Map<string, VideoInfo>; videos: number; shows: { name: string; videos: number }[]; error: string | null };

export const EMPTY_INDEX: VideoIndex = { byTitle: new Map(), videos: 0, shows: [], error: null };

/**
 * Titles compared without case, punctuation or emoji: ErsatzTV's XMLTV loses
 * emoji (src/runtime/xmltv.ts drops what is left of them).
 */
export const titleKey = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const unesc = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();

const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`).exec(xml);
  return m ? unesc(m[1]) : "";
};

/**
 * One .nfo: the video's title, its channel (<studio>, else <showtitle>, else
 * the channel folder) and its date. Null for an .nfo that isn't a single video.
 */
export function parseVideoNfo(xml: string, folderShow: string): VideoInfo | null {
  if (/<tvshow\b/.test(xml)) return null;
  const title = tag(xml, "title");
  if (!title) return null;
  const show = tag(xml, "showtitle") || tag(xml, "studio") || folderShow;
  if (!show) return null;
  const date = /^\d{4}-\d\d-\d\d/.exec(tag(xml, "aired") || tag(xml, "premiered"))?.[0] ?? null;
  return { show, title, aired: date, episode: null };
}

const MAX_DEPTH = 4;
const MAX_FILES = 50_000;

/** Every .nfo under `dir` (channel/video/file, a group folder above it at most). */
async function nfoFiles(dir: string) {
  const out: { file: string; top: string }[] = [];
  const walk = async (d: string, depth: number, top: string) => {
    if (out.length >= MAX_FILES) return;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await fs.readdir(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      const p = path.join(d, e.name);
      // the channel folder: the first one that isn't a "__group" folder
      if (e.isDirectory() && depth < MAX_DEPTH) await walk(p, depth + 1, !top && !e.name.startsWith("__") ? e.name : top);
      else if (e.isFile() && e.name.toLowerCase().endsWith(".nfo")) out.push({ file: p, top });
    }
  };
  await walk(dir, 0, "");
  return out;
}

/**
 * Episode numbers, per channel: its downloaded videos by upload date, the oldest
 * is 1 (same day: by title). A video downloaded later with an older date moves
 * the ones after it up by one. Returns each channel with its video count.
 */
export function numberEpisodes(videos: VideoInfo[]) {
  const byShow = new Map<string, VideoInfo[]>();
  for (const v of videos) byShow.set(v.show, [...(byShow.get(v.show) ?? []), v]);
  for (const list of byShow.values()) {
    // one video saved twice counts once
    const seen = new Set<string>();
    const dated = list
      .filter((v) => v.aired)
      .sort((a, b) => a.aired!.localeCompare(b.aired!) || a.title.localeCompare(b.title))
      .filter((v) => !seen.has(titleKey(v.title)) && seen.add(titleKey(v.title)));
    dated.forEach((v, i) => (v.episode = i + 1));
    for (const v of list) if (v.aired && v.episode === null) v.episode = dated.find((d) => titleKey(d.title) === titleKey(v.title))?.episode ?? null;
  }
  return [...byShow.entries()]
    .map(([name, list]) => ({ name, videos: new Set(list.map((v) => titleKey(v.title))).size }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function buildVideoIndex(dir: string): Promise<VideoIndex> {
  try {
    await fs.access(dir);
  } catch {
    return { ...EMPTY_INDEX, byTitle: new Map(), error: `Folder not found: ${dir} (is it mounted into TESN Control?)` };
  }
  const all: VideoInfo[] = [];
  for (const { file, top } of await nfoFiles(dir)) {
    let xml: string;
    try {
      xml = await fs.readFile(file, "utf8");
    } catch {
      continue;
    }
    const v = parseVideoNfo(xml, top);
    if (v && titleKey(v.title)) all.push(v);
  }
  const shows = numberEpisodes(all);
  const byTitle = new Map<string, VideoInfo>();
  const clash = new Set<string>();
  for (const v of all) {
    const k = titleKey(v.title);
    const seen = byTitle.get(k);
    // the same title on two channels: no way to tell which one airs, so neither
    if (seen && seen.show !== v.show) clash.add(k);
    else byTitle.set(k, v);
  }
  for (const k of clash) byTitle.delete(k);
  return { byTitle, videos: all.length, shows, error: null };
}

/** Rebuilt at most every 10 minutes: the guide is fetched often, downloads land rarely. */
const TTL_MS = 10 * 60_000;
const g = globalThis as { tesnVideoIndex?: { dir: string; at: number; index: Promise<VideoIndex> } };

export function videoIndex(dir: string, now = Date.now()): Promise<VideoIndex> {
  if (!dir) return Promise.resolve(EMPTY_INDEX);
  const c = g.tesnVideoIndex;
  if (c && c.dir === dir && now - c.at < TTL_MS) return c.index;
  const index = buildVideoIndex(dir);
  g.tesnVideoIndex = { dir, at: now, index };
  return index;
}
