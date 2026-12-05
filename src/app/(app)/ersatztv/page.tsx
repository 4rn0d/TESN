import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { loadConfig } from "@/config/store";
import { API_KEY_ENV, ersatztvApiKey } from "@/runtime/api-key";
import { resetChannelNow, rotateToken, runJobNow } from "@/runtime/actions";
import { recentJobs } from "@/runtime/jobs";
import { listLiveEnds } from "@/runtime/live-ends";
import { watchStatus } from "@/runtime/live-watch";
import { renderedChannels, renderStatus } from "@/runtime/plan-service";
import { getServiceToken } from "@/runtime/token";
import { workerInfo } from "@/runtime/worker";
import { Badge, Code, Disclosure, Facts, Flash, Hidden, List, Loading, Notice, Page, Section, Submit } from "../../ui";

const pre = "mt-2 overflow-x-auto rounded bg-zinc-100 p-3 font-mono text-xs select-all dark:bg-zinc-900";

export default function ErsatztvPage({ searchParams }: PageProps<"/ersatztv">) {
  return (
    <Page
      title="ErsatzTV"
      intro="How ErsatzTV plays TESN Control's plan: the renderer each channel's playout runs, the guide for your media server, and the jobs that keep it in step (live-end watch, resets after a plan change)."
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-CA", { dateStyle: "short", timeStyle: "short", hour12: false }) : "never";

async function Body({ searchParams }: Pick<PageProps<"/ersatztv">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  const base = `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const token = getServiceToken();
  const key = ersatztvApiKey();
  const watch = watchStatus();
  const worker = workerInfo();
  const ends = listLiveEnds();
  const jobs = recentJobs(30);
  const rendered = new Set(renderedChannels().map((r) => r.number));
  const renderJson = JSON.stringify({ url: base, token }, null, 2);

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section
        title="Channels"
        intro="A channel is driven by the renderer once its playout fetches a plan from here. Only those channels are ever reset by TESN Control; the others are left as they are."
      >
        <List empty="No channels configured.">
          {doc.channels.map((c) => {
            const r = renderStatus(c.number);
            const live = rendered.has(c.number);
            return (
              <Disclosure
                key={c.number}
                title={`${c.number} · ${c.name}`}
                meta={r ? `last plan ${when(r.lastFetchAt)} · ${r.lastSteps} steps · version ${r.lastVersion}` : "has never fetched a plan"}
                badges={live ? <Badge tone="ok">renderer</Badge> : <Badge>not set up</Badge>}
              >
                <div className="flex flex-col gap-3">
                  {r && (
                    <Facts
                      items={[
                        ["Last build window", `${when(r.lastFrom)} → ${when(r.lastTo)}`],
                        ["Live stretches served", r.liveSignature.length ? r.liveSignature.map((s) => s.split("|")[1]).join(" · ") : "none"],
                        ["Last reset", r.lastResetAt ? `${when(r.lastResetAt)} · ${r.lastResetReason} · ${r.lastResetResult}` : "never"],
                      ]}
                    />
                  )}
                  {live ? (
                    <form action={resetChannelNow}>
                      <Hidden name="number" value={c.number} />
                      <Submit tone="quiet">Reset playout now</Submit>
                    </form>
                  ) : (
                    <p className="text-sm text-zinc-500">
                      To drive it from here, point its playout at <Code>tesn_render_{c.number}</Code> (see “Set up the renderer”).
                    </p>
                  )}
                </div>
              </Disclosure>
            );
          })}
        </List>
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
            the channel shows up above as <Badge tone="ok">renderer</Badge>.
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

      <Section
        title="Live-end watch"
        intro={`Every 2 minutes: each block on air whose broadcast has a Twitch channel is checked with streamlink. Offline ${doc.liveWatch.offlineChecks} times in a row (never in its first ${doc.liveWatch.minLiveMinutes} min) → renderer-driven channels carrying it are reset: post-game until the end of the block's slot, then the schedule as published, so guides already downloaded stay right.`}
        actions={
          <form action={runJobNow}>
            <Hidden name="job" value="live-watch" />
            <Submit tone="quiet">Check now</Submit>
          </form>
        }
      >
        <div className="flex flex-col gap-3">
          {!worker.running && <Notice tone="warn">The worker isn&apos;t running in this process (TESN_WORKER=off?): nothing is checked on its own.</Notice>}
          {watch.streamlink && <Notice tone="error">{watch.streamlink}</Notice>}
          {!key.key && (
            <Notice tone="warn">
              No ErsatzTV API key yet: resets can&apos;t be sent. Enter it under{" "}
              <Link className="underline" href="/settings">
                Settings
              </Link>{" "}
              or set <Code>{API_KEY_ENV}</Code> in the compose file.
            </Notice>
          )}
          <Facts
            items={[
              ["Last check", when(watch.lastRunAt)],
              [
                "On air",
                watch.watching.length
                  ? watch.watching.map((w) => `${w.id.split("|")[0]} (${w.twitch ? `twitch.tv/${w.twitch}` : "no Twitch"}): ${w.note || "waiting"}`).join(" · ")
                  : "nothing",
              ],
              ["Ended early (2 days)", ends.length ? ends.map((e) => `${e.key.replace("|", " on ")} at ${when(e.endedAt)} (planned ${when(e.plannedEnd)})`).join(" · ") : "none"],
            ]}
          />
        </div>
      </Section>

      <Section
        title="Resets after a plan change"
        intro="Every 5 minutes: when the live stretches of a renderer-driven channel differ from what its playout was built with (a match added or moved, a feed swapped), the channel is reset. At most once per 10 minutes per channel."
        actions={
          <form action={runJobNow}>
            <Hidden name="job" value="replan" />
            <Submit tone="quiet">Check now</Submit>
          </form>
        }
      >
        <p className="text-sm text-zinc-500">
          Worker {worker.running ? `running since ${when(worker.startedAt)}` : "not running"}:{" "}
          {worker.jobs.map((j) => `${j.name} every ${j.everyMinutes} min`).join(", ")}.
        </p>
      </Section>

      <Section title="Job log" intro="What the worker did (checks with nothing to report aren't logged).">
        <List empty="Nothing yet.">
          {jobs.map((j) => (
            <div key={j.id} className="flex gap-3 px-4 py-2 text-sm">
              <span className="w-32 shrink-0 text-zinc-500">{when(j.startedAt)}</span>
              <span className="w-24 shrink-0 font-medium">{j.job}</span>
              <span className="shrink-0">{j.ok ? <Badge tone="ok">ok</Badge> : <Badge tone="error">failed</Badge>}</span>
              <span className="min-w-0 whitespace-pre-wrap break-words text-zinc-600 dark:text-zinc-400">{j.message}</span>
            </div>
          ))}
        </List>
      </Section>
    </>
  );
}
