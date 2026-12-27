import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { loadConfig } from "@/config/store";
import { API_KEY_ENV, ersatztvApiKey } from "@/runtime/api-key";
import { saveLiveWatch } from "@/config/actions";
import { resetChannelNow, runJobNow } from "@/runtime/actions";
import { recentJobs } from "@/runtime/jobs";
import { listLiveEnds } from "@/runtime/live-ends";
import { watchStatus } from "@/runtime/live-watch";
import { renderedChannels, renderStatus } from "@/runtime/plan-service";
import { workerInfo } from "@/runtime/worker";
import { Badge, Code, Disclosure, Facts, Field, Flash, Grid, Hidden, List, Loading, Notice, Page, Section, Submit } from "@/app/ui";
import { ERSATZTV_TABS } from "@/app/(app)/sections";

export default function ErsatztvPage({ searchParams }: PageProps<"/ersatztv">) {
  return (
    <Page
      title="ErsatzTV"
      tabs={ERSATZTV_TABS}
      intro="How ErsatzTV is following TESN Control's plan right now: each channel's renderer, and the jobs that keep it in step (live-end watch, resets after a plan change). Connecting it is under Setup."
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
  const key = ersatztvApiKey();
  const watch = watchStatus();
  const worker = workerInfo();
  const ends = listLiveEnds();
  const jobs = recentJobs(30);
  const rendered = new Set(renderedChannels().map((r) => r.number));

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
                      To drive it from here, point its playout at <Code>tesn_render_{c.number}</Code> (see <Link className="underline" href="/ersatztv/setup">Setup</Link>).
                    </p>
                  )}
                </div>
              </Disclosure>
            );
          })}
        </List>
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
          <List>
            <Disclosure title="Watch settings" meta={`${doc.liveWatch.offlineChecks} offline checks in a row · never before ${doc.liveWatch.minLiveMinutes} min`}>
              <form action={saveLiveWatch} className="flex flex-col gap-3">
                <Grid cols={3}>
                  <Field label="Offline checks in a row" name="offlineChecks" type="number" min={1} defaultValue={doc.liveWatch.offlineChecks} />
                  <Field
                    label="Never end before (min after start)"
                    name="minLiveMinutes"
                    type="number"
                    min={0}
                    defaultValue={doc.liveWatch.minLiveMinutes}
                    hint="Protects the pre-show."
                  />
                </Grid>
                <div>
                  <Submit>Save live watch</Submit>
                </div>
              </form>
            </Disclosure>
          </List>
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
