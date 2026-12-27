import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { loadConfig } from "@/config/store";
import { API_KEY_ENV, ersatztvApiKey } from "@/runtime/api-key";
import { rotateToken } from "@/runtime/actions";
import { getServiceToken } from "@/runtime/token";
import { Badge, Code, Disclosure, Facts, Flash, Loading, Page, Section, Submit } from "@/app/ui";
import { ERSATZTV_TABS } from "@/app/(app)/sections";
import { ApiKeyForm } from "../api-key-form";

const pre = "mt-2 overflow-x-auto rounded bg-zinc-100 p-3 font-mono text-xs select-all dark:bg-zinc-900";

export default function ErsatztvSetupPage({ searchParams }: PageProps<"/ersatztv/setup">) {
  return (
    <Page
      title="ErsatzTV"
      tabs={ERSATZTV_TABS}
      intro="Connecting ErsatzTV once: the API key TESN Control resets playouts with, the renderer each channel's playout runs, and the guide for your media server."
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/ersatztv/setup">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  const base = `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const token = getServiceToken();
  const apiKey = ersatztvApiKey().source;
  const renderJson = JSON.stringify({ url: base, token }, null, 2);

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section
        id="api-key"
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
        title="Set up the renderer"
        intro="One generic script replays the plan; a two-line wrapper per channel tells it which channel it is. Trying it first on a spare test channel is the safest start."
      >
        <ol className="flex list-decimal flex-col gap-4 pl-5 text-sm">
          <li>
            Download <a className="underline" href="/ersatztv/files/tesn_render.py">tesn_render.py</a> and the wrapper of each channel (
            {doc.channels.map((c, i) => (
              <span key={c.number}>
                {i > 0 && ", "}
                <a className="underline" href={`/ersatztv/files/tesn_render_${c.number}.py`}>
                  tesn_render_{c.number}.py
                </a>
              </span>
            ))}
            ) into ErsatzTV&apos;s scripted-schedules scripts folder.
          </li>
          <li>
            Write <Code>/config/tesn/render.json</Code> in the ErsatzTV config folder (holds the service token: keep it there, not in Git):
            <Disclosure title="Show render.json">
              <pre className={pre}>{renderJson}</pre>
              <p className="mt-2 text-xs text-zinc-500">
                The URL is how this page was opened. ErsatzTV must reach it from its container: use the LAN address of the
                TESN Control host if this one doesn&apos;t work from there.
              </p>
            </Disclosure>
          </li>
          <li>
            Make sure the channel exists under{" "}
            <Link className="underline" href="/channels">
              Channels
            </Link>{" "}
            here with the same number as in ErsatzTV, so it has a plan. In ErsatzTV, give that channel a <b>Scripted</b>{" "}
            schedule whose script is <Code>tesn_render_&lt;number&gt;</Code>.
          </li>
          <li>
            Reset its playout. The log is <Code>/tmp/tesn_render.log</Code> in the ErsatzTV container (plan version per build), and
            the channel shows up under Status as <Badge tone="ok">renderer</Badge>.
          </li>
        </ol>
      </Section>

      <Section title="Guide (XMLTV)" intro="ErsatzTV's guide with TESN's live programmes rewritten: no “LIVE ·” prefix, match-ups, match list, live flag. Never scores.">
        <Facts
          items={[
            ["Guide URL", <Code key="u">{`${base}/xmltv.xml?token=…`}</Code>],
            ["Source", <Code key="s">{`${doc.settings.ersatztvUrl.replace(/\/$/, "")}/iptv/xmltv.xml`}</Code>],
          ]}
        />
        <Disclosure title="Show the full URL (with token)">
          <pre className={pre}>{`${base}/xmltv.xml?token=${token}`}</pre>
        </Disclosure>
        <p className="mt-3 text-sm text-zinc-500">
          Give this URL to your media server (Jellyfin, Plex, …) as its XMLTV guide once your channels run on the renderer.
        </p>
      </Section>

      <Section
        title="Service token"
        intro="Used by the renderer (render.json) and the guide URL. Not part of the config export."
        actions={
          <form action={rotateToken}>
            <Submit tone="quiet">New token</Submit>
          </form>
        }
      >
        <p className="text-sm text-zinc-500">A new token stops the old one at once: update render.json and the guide URL in your media server right after.</p>
      </Section>

    </>
  );
}
