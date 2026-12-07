import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { saveFiller, saveLiveWatch, saveSettings, saveTiming } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { API_KEY_ENV, ersatztvApiKey } from "@/runtime/api-key";
import { videoIndex } from "@/runtime/video-index";
import { ApiKeyForm } from "./api-key-form";
import { Badge, Code, Field, Flash, Grid, Loading, Notice, Page, Section, Submit, TextArea } from "../../ui";

export default function SettingsPage({ searchParams }: PageProps<"/settings">) {
  return (
    <Page title="Settings" intro="Where the services are, and the timing rules every live block follows.">
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

const isLoopback = (url: string) => /\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(url);

async function Body({ searchParams }: Pick<PageProps<"/settings">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const { settings: s, timing: t, liveWatch: w } = loadConfig();
  const apiKey = ersatztvApiKey().source;
  const videos = s.videosDir ? await videoIndex(s.videosDir) : null;
  const bo = Object.entries(t.boMinutes)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([k, v]) => `Bo${k} = ${v}`)
    .join("\n");

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section title="Services" intro="Addresses as seen from where TESN Control runs.">
        {isLoopback(s.ersatztvUrl) && (
          <Notice tone="warn">
            <Code>{s.ersatztvUrl}</Code> points at this container itself, not ErsatzTV. Use an address ErsatzTV can be
            reached at from here (its LAN address, or its service name on a shared Docker network).
          </Notice>
        )}
        <form action={saveSettings} className="flex flex-col gap-3">
          <Grid cols={2}>
            <Field label="vlrggapi URL" name="vlrApiUrl" defaultValue={s.vlrApiUrl} mono />
            <Field label="ErsatzTV URL" name="ersatztvUrl" defaultValue={s.ersatztvUrl} mono />
            <Field
              label="Dispatcharr URL"
              name="dispatcharrUrl"
              defaultValue={s.dispatcharrUrl}
              required={false}
              mono
              hint="Plain http:// only. Fills the relay URL in the remote-stream helper on each broadcast."
            />
            <Field
              label="Remote streams folder"
              name="remoteStreamsDir"
              defaultValue={s.remoteStreamsDir}
              required={false}
              mono
              placeholder="/remote_streams"
              hint="ErsatzTV's Remote Streams library folder, as mounted into TESN Control (see the compose file). “Write remote stream” puts the YAML files here."
            />
            <Field label="Time zone" name="timezone" defaultValue={s.timezone} mono hint="IANA name, e.g. America/Toronto" />
          </Grid>
          <input type="hidden" name="videosDir" value={s.videosDir} />
          <div>
            <Submit>Save services</Submit>
          </div>
        </form>
      </Section>

      <Section
        title="Downloaded videos as episodes"
        intro="Videos saved with an .nfo file beside each one, such as a YouTube downloader's, air as one-off programmes. With their folder set, the guide shows each one as an episode: the channel (the .nfo's studio) as the show, the video's title as the episode, numbered by upload date among that channel's videos in the folder (the oldest is episode 1), with its date."
        actions={videos ? (videos.error ? <Badge tone="warn">not found</Badge> : <Badge tone="ok">{videos.videos} videos</Badge>) : <Badge>off</Badge>}
      >
        <form action={saveSettings} className="flex flex-col gap-3">
          {/* the rest of Services, so saving here keeps it */}
          <input type="hidden" name="vlrApiUrl" value={s.vlrApiUrl} />
          <input type="hidden" name="ersatztvUrl" value={s.ersatztvUrl} />
          <input type="hidden" name="dispatcharrUrl" value={s.dispatcharrUrl} />
          <input type="hidden" name="remoteStreamsDir" value={s.remoteStreamsDir} />
          <input type="hidden" name="timezone" value={s.timezone} />
          <Field
            label="Videos folder"
            name="videosDir"
            defaultValue={s.videosDir}
            required={false}
            mono
            placeholder="/videos"
            hint="The downloads folder, mounted read-only into TESN Control (see the compose file). Empty: off. Read again every 10 minutes."
          />
          {videos?.error && <Notice tone="warn">{videos.error}</Notice>}
          {videos && !videos.error && (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {videos.videos} videos from {videos.shows.length} channel(s){videos.shows.length ? `: ${videos.shows.map((x) => `${x.name} (${x.videos})`).join(", ")}` : ""}.
            </p>
          )}
          <div>
            <Submit>Save videos folder</Submit>
          </div>
        </form>
      </Section>

      <Section
        title="Filler (ad breaks)"
        intro="Short clips, such as ads or bumpers, that fill the time between programmes so the next one starts on time. The last clip of a break is cut at the boundary, so keep them short (about 30 seconds). In the guide, a break is part of the programme before it."
        actions={s.fillerQuery ? <Badge tone="ok">all channels</Badge> : <Badge>per channel</Badge>}
      >
        <form action={saveFiller} className="flex flex-col gap-3">
          <Field
            label="ErsatzTV search"
            name="fillerQuery"
            defaultValue={s.fillerQuery}
            required={false}
            mono
            placeholder="library_id:<ads library>"
            hint="Same syntax as ErsatzTV's search, e.g. library_name:&quot;Ads&quot;. Set: every channel's FILLER pool uses it. Empty: each channel keeps its own FILLER pool."
          />
          <Field
            label="Ads stream (until a broadcast is live)"
            name="adsStreamUrl"
            defaultValue={s.adsStreamUrl}
            required={false}
            mono
            placeholder="http://<ersatztv host>:8409/iptv/channel/<ads channel>.ts"
            hint="An ErsatzTV channel that plays only ads. Set: a live block plays it until its broadcast's Twitch channel is online (checked every 2 min), then switches to the live stream. The playout and guide don't change. Write each broadcast's remote stream again after setting or clearing it. Empty: the relay plays from the block's start, live or not."
          />
          <Grid cols={3}>
            <Field
              label="Start programmes every (min)"
              name="alignMinutes"
              type="number"
              min={0}
              max={60}
              defaultValue={s.alignMinutes}
              hint="15 = on :00, :15, :30 and :45, with filler until the next mark. 0 = back to back."
            />
          </Grid>
          <div>
            <Submit>Save filler</Submit>
          </div>
        </form>
      </Section>

      <Section
        title="ErsatzTV API key"
        intro="Lets TESN Control reset playouts (live-end watch, plan changes, the Reset button). Find it in ErsatzTV's settings or its api-secrets.json. Kept out of the config export."
        actions={
          apiKey === "env" ? (
            <Badge tone="ok">set in the compose file</Badge>
          ) : apiKey === "settings" ? (
            <Badge tone="ok">set</Badge>
          ) : (
            <Badge tone="warn">not set</Badge>
          )
        }
      >
        <ApiKeyForm source={apiKey} envName={API_KEY_ENV} />
      </Section>

      <Section
        title="Live block timing"
        intro="A block starts at the first match minus the pre-show (rounded down to the quarter-hour) and ends after the last match's best-of length plus the overrun buffer (rounded up)."
      >
        <form action={saveTiming} className="flex flex-col gap-3">
          <Grid cols={3}>
            <Field label="Pre-show (min)" name="preshowMinutes" type="number" min={0} defaultValue={t.preshowMinutes} />
            <Field label="Overrun buffer (min)" name="overrunBufferMinutes" type="number" min={0} defaultValue={t.overrunBufferMinutes} />
            <Field label="Recap / Post Game (min)" name="recapMinutes" type="number" min={0} defaultValue={t.recapMinutes} />
          </Grid>
          <TextArea label="Best-of lengths (min), one per line" name="boMinutes" rows={3} defaultValue={bo} required />
          <div>
            <Submit>Save timing</Submit>
          </div>
        </form>
      </Section>

      <Section title="Live end watch" intro="Ends a block early when its Twitch channel has been offline long enough.">
        <form action={saveLiveWatch} className="flex flex-col gap-3">
          <Grid cols={3}>
            <Field label="Offline checks in a row" name="offlineChecks" type="number" min={1} defaultValue={w.offlineChecks} />
            <Field
              label="Never end before (min after start)"
              name="minLiveMinutes"
              type="number"
              min={0}
              defaultValue={w.minLiveMinutes}
              hint="Protects the pre-show."
            />
          </Grid>
          <div>
            <Submit>Save live watch</Submit>
          </div>
        </form>
      </Section>
    </>
  );
}
