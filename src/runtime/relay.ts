import type { FeedConfig, Settings } from "@/config/schema";
import { relayUrl } from "@/relay/remote-stream";
import { isOnline, twitchName } from "./live-watch";
import { freshTwitchStatus } from "./twitch-status";

/**
 * The relay ErsatzTV plays for a live block, when Settings → Filler → Ads
 * stream is set (remote stream url: <app>/api/etv/relay/<liveKey>).
 *
 * The playout and the guide never change: the live item airs from the block's
 * planned start, as before. What it plays is decided here, per connection:
 *   - the broadcast's Twitch channel is online (or unknown, or not set): the
 *     Dispatcharr relay, bytes passed through;
 *   - offline: the ads stream (an ErsatzTV channel playing only ads). Every
 *     POLL_MS the status is looked at again (the live watch refreshes it every
 *     2 minutes); once online, this response ends. ErsatzTV is still inside the
 *     live item, so it reopens the URL, and this time gets the live relay.
 *   - Dispatcharr doesn't answer: ads too, and the live relay is tried again
 *     after LIVE_RETRY_MS (never a tight reconnect loop).
 * Each response carries one source only: switching closes it.
 */

export const POLL_MS = 15_000;
/** A status older than this (worker off, app restarted) is checked again by the relay itself. */
export const STALE_MS = 5 * 60_000;
/** After the live relay failed to open, ads for at least this long. */
export const LIVE_RETRY_MS = 2 * 60_000;
const CONNECT_TIMEOUT_MS = 10_000;

export type RelaySource = "live" | "ads";
type Check = (channel: string) => Promise<{ online: boolean | null }>;

const g = globalThis as unknown as { tesnRelayFailed?: Map<string, number> };
const failedUntil = () => (g.tesnRelayFailed ??= new Map());
const liveFailing = (liveKey: string, now: number) => (failedUntil().get(liveKey) ?? 0) > now;

/** Which source a new connection gets. */
export async function chooseSource(feed: FeedConfig, check: Check = isOnline, now = Date.now()): Promise<RelaySource> {
  const twitch = twitchName(feed.twitch);
  if (!twitch) return "live"; // nothing to check: as before
  if (liveFailing(feed.liveKey, now)) return "ads";
  const online = await freshTwitchStatus(twitch, STALE_MS, check, now);
  return online === false ? "ads" : "live"; // unknown: as before
}

/** Open a stream and wait for its headers only (a live TS stream never ends). */
async function open(url: string, fetchImpl: typeof fetch) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONNECT_TIMEOUT_MS);
  try {
    const r = await fetchImpl(url, { signal: ctrl.signal, cache: "no-store" });
    clearTimeout(timer);
    if (!r.ok || !r.body) {
      ctrl.abort();
      return { ok: false as const, detail: `HTTP ${r.status}` };
    }
    return { ok: true as const, body: r.body, abort: () => ctrl.abort() };
  } catch (e) {
    clearTimeout(timer);
    return { ok: false as const, detail: ctrl.signal.aborted ? `no answer in ${CONNECT_TIMEOUT_MS / 1000} s` : (e as Error).message };
  }
}

/** Pass `body` through; every `pollMs`, end the response when `stop()` says so. */
function pipe(
  source: { body: ReadableStream<Uint8Array>; abort: () => void },
  signal: AbortSignal,
  stop: (() => Promise<boolean>) | null,
  pollMs: number,
  headers: Record<string, string>,
) {
  const reader = source.body.getReader();
  let timer: ReturnType<typeof setInterval> | undefined;
  let closed = false;
  const cleanup = () => {
    closed = true;
    if (timer) clearInterval(timer);
    reader.cancel().catch(() => {});
    source.abort();
  };
  signal.addEventListener("abort", cleanup, { once: true });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (!stop) return;
      timer = setInterval(() => {
        void stop().then((yes) => {
          if (!yes || closed) return;
          cleanup();
          controller.close();
        });
      }, pollMs);
    },
    async pull(controller) {
      if (closed) return;
      try {
        const { done, value } = await reader.read();
        if (closed) return;
        if (done) {
          cleanup();
          controller.close();
        } else controller.enqueue(value);
      } catch {
        if (closed) return;
        cleanup();
        controller.close();
      }
    },
    cancel: cleanup,
  });
  return new Response(stream, { headers: { "content-type": "video/mp2t", "cache-control": "no-store", ...headers } });
}

export type RelayOptions = {
  feed: FeedConfig;
  settings: Settings;
  /** Aborted when ErsatzTV disconnects. */
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
  check?: Check;
  pollMs?: number;
  now?: () => number;
};

export async function relayResponse({ feed, settings, signal, fetchImpl = fetch, check = isOnline, pollMs = POLL_MS, now = Date.now }: RelayOptions) {
  if (!feed.dispatcharrUuid) return new Response(`${feed.liveKey}: no Dispatcharr channel set on this broadcast`, { status: 404 });
  const liveUrl = relayUrl(settings, feed.dispatcharrUuid);
  const adsUrl = settings.adsStreamUrl;
  let source: RelaySource = adsUrl ? await chooseSource(feed, check, now()) : "live";

  if (source === "live") {
    const live = await open(liveUrl, fetchImpl);
    if (live.ok) return pipe(live, signal, null, pollMs, { "x-tesn-relay": "live" });
    if (!adsUrl) return new Response(`live relay unavailable: ${live.detail}`, { status: 502 });
    failedUntil().set(feed.liveKey, now() + LIVE_RETRY_MS);
    source = "ads";
  }

  const ads = await open(adsUrl, fetchImpl);
  if (!ads.ok) return new Response(`ads stream unavailable: ${ads.detail}`, { status: 502 });
  const twitch = twitchName(feed.twitch);
  // switch to live once the broadcast is online and the live relay isn't in its retry wait
  const stop = async () => {
    const t = now();
    if (liveFailing(feed.liveKey, t)) return false;
    if (!twitch) return true; // here only after a failed live relay: try it again
    return (await freshTwitchStatus(twitch, STALE_MS, check, t)) === true;
  };
  return pipe(ads, signal, stop, pollMs, { "x-tesn-relay": "ads" });
}
