import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { saveLiveWatch, saveSettings, saveTiming } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { saveErsatztvApiKey } from "@/runtime/actions";
import { API_KEY_ENV, ersatztvApiKey } from "@/runtime/api-key";
import { Badge, Check, Code, Field, Flash, Grid, Loading, Notice, Page, Section, Submit, TextArea } from "../../ui";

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
            <Code>{s.ersatztvUrl}</Code> only works from inside the ErsatzTV container (that is where the old
            scripts ran). TESN Control runs in its own container: use the LAN address of the ErsatzTV host.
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
          <div>
            <Submit>Save services</Submit>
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
        {apiKey === "env" ? (
          <p className="text-sm text-zinc-500">
            From <Code>{API_KEY_ENV}</Code> in the compose file, which wins over this page. Change it there.
          </p>
        ) : (
          <form action={saveErsatztvApiKey} className="flex flex-col gap-3">
            <Grid cols={2}>
              <Field
                label={apiKey ? "New key (leave the current one: don't save)" : "API key"}
                name="apiKey"
                type="password"
                autoComplete="off"
                required={false}
                mono
                hint={
                  <>
                    Or set <Code>{API_KEY_ENV}</Code> in the compose file instead.
                  </>
                }
              />
            </Grid>
            <div className="flex items-center gap-4">
              <Submit>Save key</Submit>
              {apiKey && <Check label="Remove the stored key" name="clear" />}
            </div>
          </form>
        )}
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
