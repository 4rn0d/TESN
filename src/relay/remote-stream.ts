import type { FeedConfig, Settings } from "@/config/schema";

// Pure helpers shared by the relay section (UI) and the write action.

/** The title a relay search looks for: `title:"VCT EMEA"` → VCT EMEA. */
export const searchedTitle = (search: string | null | undefined) => search?.match(/title:"([^"]+)"/)?.[1] ?? null;
export const searchedLibrary = (search: string | null | undefined) => search?.match(/library_id:(\d+)/)?.[1] ?? null;

/** A title usable as a file name: letters, digits, spaces and a few safe signs; no path parts. */
export const isSafeTitle = (title: string) =>
  title.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N} ._()'&+-]*$/u.test(title) && !title.includes("..");

export const relayUrl = (settings: Settings, uuid: string | null) =>
  `${(settings.dispatcharrUrl || "http://<dispatcharr host>:9191").replace(/\/+$/, "")}/proxy/ts/stream/${uuid ?? "<channel-uuid>"}`;

/** The relay through TESN Control (ads until the broadcast is online): Settings → Filler → Ads stream set. */
export const proxiedRelayUrl = (appBase: string, liveKey: string, token: string) =>
  `${appBase.replace(/\/+$/, "")}/api/etv/relay/${encodeURIComponent(liveKey)}?token=${encodeURIComponent(token)}`;

/** What the remote stream file points at: TESN Control's relay when an ads stream is set, else Dispatcharr. */
export const remoteStreamUrl = (settings: Settings, uuid: string | null, liveKey: string, appBase: string, token: string) =>
  settings.adsStreamUrl ? proxiedRelayUrl(appBase, liveKey, token) : relayUrl(settings, uuid);

/** ErsatzTV remote stream: plain http:// relay, live (never script:, never https://). */
export const remoteStreamYaml = (url: string) => `url: "${url}"\nis_live: true\n`;

/** Where the file goes, as TESN Control sees it. Null until the folder is set. */
export const remoteStreamPath = (settings: Settings, title: string) =>
  settings.remoteStreamsDir ? `${settings.remoteStreamsDir.replace(/\/+$/, "")}/${title}.yml` : null;

/** The search to propose for a feed without one, or null when the library id is unknown. */
export function proposedSearch(title: string, allFeeds: FeedConfig[]) {
  const library = allFeeds.map((f) => searchedLibrary(f.relaySearch)).find(Boolean);
  return library ? `library_id:${library} AND title:"${title}"` : null;
}
