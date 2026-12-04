import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { FeedConfig, Settings } from "@/config/schema";
import { proxiedRelayUrl, remoteStreamUrl } from "@/relay/remote-stream";
import { LIVE_RETRY_MS, relayResponse } from "./relay";
import { recordTwitchStatus } from "./twitch-status";

const UUID = "1b2c3d4e-0000-0000-0000-000000000000";
const settings: Settings = { ...DEFAULT_SETTINGS, dispatcharrUrl: "http://dispatcharr:9191", adsStreamUrl: "http://ersatztv:8409/iptv/channel/198.ts" };
const LIVE = `http://dispatcharr:9191/proxy/ts/stream/${UUID}`;

let n = 0;
/** A feed with its own Twitch channel and live key, so tests don't share the in-memory status. */
const feed = (over: Partial<FeedConfig> = {}): FeedConfig => {
  n++;
  return {
    liveKey: `LIVE_T${n}`,
    suffix: "",
    channels: [`twitch.tv/t${n}`],
    twitch: `t${n}`,
    language: "en",
    relaySearch: null,
    dispatcharrUuid: UUID,
    remoteStreamYaml: null,
    ...over,
  };
};

/** Fake upstreams: each URL streams its name every 5 ms, forever; `down` URLs answer 503. */
function fakeFetch(down: string[] = []) {
  const opened: string[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    opened.push(u);
    if (down.includes(u)) return new Response("no", { status: 503 });
    const name = u === LIVE ? "live" : "ads";
    let timer: ReturnType<typeof setInterval>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        timer = setInterval(() => c.enqueue(new TextEncoder().encode(name)), 5);
        init?.signal?.addEventListener("abort", () => clearInterval(timer));
      },
      cancel() {
        clearInterval(timer);
      },
    });
    return new Response(body, { status: 200 });
  }) as typeof fetch;
  return { impl, opened };
}

/** Reads `r` (or an open reader) until it ends or `ms` pass; cancels it at the end unless `keep`. */
async function drain(r: Response | ReadableStreamDefaultReader<Uint8Array>, ms: number, keep = false) {
  const reader = r instanceof Response ? r.body!.getReader() : r;
  let text = "";
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const next = await Promise.race([reader.read(), new Promise<null>((res) => setTimeout(() => res(null), deadline - Date.now()))]);
    if (next === null) break;
    if (next.done) return { text, ended: true };
    text += new TextDecoder().decode(next.value);
  }
  if (!keep) void reader.cancel();
  return { text, ended: false };
}

const neverChecked = async (): Promise<{ online: boolean | null }> => {
  throw new Error("no streamlink in tests");
};

describe("relay (ads until the broadcast is live)", () => {
  it("passes the live relay through when the broadcast is online", async () => {
    const f = feed();
    recordTwitchStatus(f.twitch!, true);
    const { impl, opened } = fakeFetch();
    const r = await relayResponse({ feed: f, settings, signal: new AbortController().signal, fetchImpl: impl, check: neverChecked, pollMs: 10 });
    expect(r.headers.get("x-tesn-relay")).toBe("live");
    expect(opened).toEqual([LIVE]);
    const { text, ended } = await drain(r, 60);
    expect(text).toMatch(/^(live)+$/);
    expect(ended).toBe(false);
  });

  it("plays ads while offline, and ends the response once the broadcast is online (ErsatzTV reopens onto live)", async () => {
    const f = feed();
    recordTwitchStatus(f.twitch!, false);
    const { impl, opened } = fakeFetch();
    const r = await relayResponse({ feed: f, settings, signal: new AbortController().signal, fetchImpl: impl, check: neverChecked, pollMs: 10 });
    expect(r.headers.get("x-tesn-relay")).toBe("ads");
    expect(opened).toEqual([settings.adsStreamUrl]);
    expect((await drain(r, 40)).ended).toBe(false); // still offline: keeps playing ads

    const r2 = await relayResponse({ feed: f, settings, signal: new AbortController().signal, fetchImpl: impl, check: neverChecked, pollMs: 10 });
    setTimeout(() => recordTwitchStatus(f.twitch!, true), 30);
    const { text, ended } = await drain(r2, 500);
    expect(text).toMatch(/^(ads)+$/);
    expect(ended).toBe(true);
    const again = await relayResponse({ feed: f, settings, signal: new AbortController().signal, fetchImpl: impl, check: neverChecked, pollMs: 10 });
    expect(again.headers.get("x-tesn-relay")).toBe("live");
    void again.body!.cancel();
  });

  it("plays ads when Dispatcharr doesn't answer, and tries live again only after the retry wait", async () => {
    const f = feed();
    recordTwitchStatus(f.twitch!, true);
    const { impl, opened } = fakeFetch([LIVE]);
    let t = Date.now();
    const r = await relayResponse({ feed: f, settings, signal: new AbortController().signal, fetchImpl: impl, check: neverChecked, pollMs: 10, now: () => t });
    expect(r.headers.get("x-tesn-relay")).toBe("ads");
    expect(opened).toEqual([LIVE, settings.adsStreamUrl]);
    const reader = r.body!.getReader();
    expect((await drain(reader, 50, true)).ended).toBe(false); // online, but the live relay failed: no reconnect loop
    t += LIVE_RETRY_MS + 1;
    expect((await drain(reader, 500)).ended).toBe(true);
  });

  it("plays the live relay as before with no ads stream, no Twitch channel, or an unclear check", async () => {
    const { impl } = fakeFetch();
    const go = async (f: FeedConfig, s: Settings, check = neverChecked) =>
      (await relayResponse({ feed: f, settings: s, signal: new AbortController().signal, fetchImpl: impl, check, pollMs: 10 })).headers.get("x-tesn-relay");
    const off = feed();
    recordTwitchStatus(off.twitch!, false);
    expect(await go(off, { ...settings, adsStreamUrl: "" })).toBe("live");
    expect(await go(feed({ twitch: null }), settings)).toBe("live");
    expect(await go(feed(), settings, async () => ({ online: null }))).toBe("live");
    // never checked yet: the relay checks once itself
    expect(await go(feed(), settings, async () => ({ online: false }))).toBe("ads");
  });

  it("writes the remote stream at TESN Control's relay only when an ads stream is set", () => {
    expect(remoteStreamUrl(settings, UUID, "LIVE_AMERICAS", "http://tesn:3000/", "tok")).toBe(
      "http://tesn:3000/api/etv/relay/LIVE_AMERICAS?token=tok",
    );
    expect(proxiedRelayUrl("http://tesn:3000", "LIVE_AMERICAS", "a/b")).toBe("http://tesn:3000/api/etv/relay/LIVE_AMERICAS?token=a%2Fb");
    expect(remoteStreamUrl({ ...settings, adsStreamUrl: "" }, UUID, "LIVE_AMERICAS", "http://tesn:3000", "tok")).toBe(LIVE);
  });
});
