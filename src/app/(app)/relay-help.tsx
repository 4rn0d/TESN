import Link from "next/link";
import { checkRelay, writeRemoteStream } from "@/config/actions";
import type { FeedConfig, Settings } from "@/config/schema";
import {
  proposedSearch,
  relayUrl,
  remoteStreamPath,
  remoteStreamUrl,
  remoteStreamYaml,
  searchedTitle,
} from "@/relay/remote-stream";
import { appBaseUrl } from "@/runtime/app-url";
import { getServiceToken } from "@/runtime/token";
import { Check, Code, Field, Hidden, Notice, Submit } from "@/app/ui";

const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pre = "mt-2 overflow-x-auto rounded bg-zinc-100 p-3 font-mono text-xs select-all dark:bg-zinc-900";

/**
 * Set up the remote stream a feed airs through: Dispatcharr channel (by hand),
 * then one button that checks the relay, writes the YAML into the Remote
 * Streams folder and records UUID, file and relay search on the feed.
 */
export async function RelayHelp({
  feed,
  settings,
  allFeeds,
  suggestedTitle,
  back,
}: {
  feed: FeedConfig;
  settings: Settings;
  /** Every feed in the config, to warn about relay searches that would match each other. */
  allFeeds: FeedConfig[];
  /** File title to propose when the feed has no relay search yet, e.g. "VCT EMEA". */
  suggestedTitle: string;
  /** Page to return to after the action: /regions or /events/<id>. */
  back: string;
}) {
  const title = searchedTitle(feed.relaySearch) ?? suggestedTitle;
  const search = feed.relaySearch ?? proposedSearch(title, allFeeds);
  const source = feed.twitch
    ? `https://twitch.tv/${feed.twitch}`
    : (feed.channels.find((c) => c !== "*")?.replace(/^(?!https?:\/\/)/, "https://") ?? "<stream URL>");
  const url = relayUrl(settings, feed.dispatcharrUuid);
  // what the file points at: TESN Control's relay (ads until live) when an ads stream is set
  const fileUrl = remoteStreamUrl(settings, feed.dispatcharrUuid, feed.liveKey, await appBaseUrl(), getServiceToken());
  const target = feed.remoteStreamYaml ?? remoteStreamPath(settings, title);
  const missing = [
    !settings.dispatcharrUrl && "Dispatcharr URL",
    !settings.remoteStreamsDir && "Remote streams folder",
  ].filter(Boolean);

  // ErsatzTV matches title:"…" as a phrase: a title containing another feed's
  // searched title would be picked up by that feed's relay search too.
  const clashes = allFeeds
    .filter((f) => f.liveKey !== feed.liveKey)
    .map((f) => ({ key: f.liveKey, t: searchedTitle(f.relaySearch) }))
    .filter((o): o is { key: string; t: string } => !!o.t)
    .filter(({ t }) => title.toLowerCase().includes(t.toLowerCase()) || t.toLowerCase().includes(title.toLowerCase()));

  const byHand = [
    `curl -s -o /dev/null -m 10 -w '%{http_code}\\n' ${shellQuote(url)}`,
    `sudo tee ${shellQuote(target ?? `<remote streams folder>/${title}.yml`)} > /dev/null <<'EOF'`,
    remoteStreamYaml(fileUrl) + "EOF",
  ].join("\n");

  return (
    <div className="text-sm">
      <ol className="flex list-decimal flex-col gap-3 pl-5">
        <li>
          In Dispatcharr, add a channel <Code>{title}</Code> with the <b>Streamlink</b> profile and the stream{" "}
          <Code>{source}</Code>. Copy its UUID.
        </li>
        <li>
          Paste the UUID. <b>Check relay</b> only asks Dispatcharr for the stream (nothing is written).{" "}
          <b>Write</b> checks it too, and only if it answers writes{" "}
          {target ? <Code>{target}</Code> : <>the file</>} (ErsatzTV titles it after the file name, which the relay
          search finds) and saves the UUID and relay search on this feed.
          {missing.length > 0 ? (
            <div className="mt-2">
              <Notice tone="warn">
                Set the {missing.join(" and ")} under <Link href="/settings" className="underline">Settings</Link>{" "}
                first.
              </Notice>
            </div>
          ) : (
            <form action={writeRemoteStream} className="mt-2 flex flex-col gap-3">
              <Hidden name="liveKey" value={feed.liveKey} />
              <Hidden name="back" value={back} />
              <Field
                label="Dispatcharr channel UUID"
                name="dispatcharrUuid"
                defaultValue={feed.dispatcharrUuid}
                mono
                placeholder="1b2c3d4e-0000-0000-0000-000000000000"
              />
              {!feed.relaySearch && (
                <Field
                  label="ErsatzTV relay search"
                  name="relaySearch"
                  defaultValue={search}
                  mono
                  placeholder={`library_id:<remote streams library> AND title:"${title}"`}
                  hint='The file is named after its title:"…", so this search finds it and nothing else.'
                />
              )}
              <Check
                name="force"
                label="Write even if the relay doesn't answer (setting it up before the stream is live)"
              />
              <div className="flex gap-2">
                <Submit tone="quiet" formAction={checkRelay}>
                  Check relay
                </Submit>
                <Submit tone={feed.remoteStreamYaml ? "quiet" : "primary"}>
                  {feed.remoteStreamYaml ? "Write it again (forces a re-probe)" : "Write remote stream"}
                </Submit>
              </div>
            </form>
          )}
          <p className="mt-2 text-xs text-zinc-500">The file it writes:</p>
          <pre className={pre}>{remoteStreamYaml(fileUrl)}</pre>
          {settings.adsStreamUrl && (
            <p className="mt-2 text-xs text-zinc-500">
              It points at TESN Control, which plays the ads stream (Settings → Filler) until{" "}
              {feed.twitch ? <Code>twitch.tv/{feed.twitch}</Code> : "the broadcast's Twitch channel"} is online, then the
              Dispatcharr relay.{!feed.twitch && " No Twitch channel is set on this broadcast, so it always plays the relay."}
            </p>
          )}
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-zinc-500">Or by hand, on the ErsatzTV host</summary>
            <pre className={pre}>{byHand}</pre>
          </details>
        </li>
        <li>
          In ErsatzTV, scan the <b>Remote Streams</b> library, then reset the playouts of the channels that carry this
          feed. Probe → scan → reset, in that order.
        </li>
        <li>
          {feed.relaySearch ? (
            <>
              Relay search: <Code>{feed.relaySearch}</Code>. Tick this broadcast on the channels that should air it.
            </>
          ) : (
            <>Once written, tick this broadcast on the channels that should air it.</>
          )}
        </li>
      </ol>
      {clashes.length > 0 && (
        <p className="mt-3 text-amber-700 dark:text-amber-400">
          The title <Code>{title}</Code> overlaps{" "}
          {clashes.map((c, i) => (
            <span key={c.key}>
              {i > 0 && ", "}
              <Code>{c.t}</Code> ({c.key})
            </span>
          ))}
          : one relay search would find both files. Pick titles that don&apos;t contain each other.
        </p>
      )}
    </div>
  );
}
