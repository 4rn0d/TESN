import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteBroadcast, deleteRegion, moveBroadcast, moveRegion, saveBroadcast, saveRegion } from "@/config/actions";
import { allFeeds, type RegionConfig } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { Code, Field, Flash, Grid, Hidden, Loading, Notice, Page, Section, Submit } from "../../ui";
import { FeedForm, MoveButtons } from "../feed-form";
import { RelayHelp } from "../relay-help";

export default function RegionsPage({ searchParams }: PageProps<"/regions">) {
  return (
    <Page
      title="Regions & broadcasts"
      intro={
        <>
          Regions are matched top to bottom against the event title. Each has a rank (lower = more important when blocks overlap) and its official broadcasts. Every event
          in a region can air on them; a match airs on the first broadcast that lists one of its streams, so a regional
          qualifier in another language (e.g. on <Code>valorant_br</Code>) never goes live.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/regions">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const { events } = await resolveEvents();
  const carriedBy = (key: string) => doc.channels.filter((c) => c.liveKeys.includes(key)).map((c) => c.number);

  return (
    <>
      <Flash saved={saved} error={error} />
      {doc.regions.map((r, i) => {
        const waiting = events.filter((e) => e.region === r.key && e.included && e.feeds.length === 0 && e.tier && e.tier <= doc.classification.minLiveTier);
        return (
          <Section
            key={r.key}
            title={`${r.name} · rank ${r.rank}`}
            intro={`${events.filter((e) => e.region === r.key && e.included).length} current VCT event(s) · ${r.broadcasts.length} broadcast(s)`}
            actions={<MoveButtons action={moveRegion} hidden={{ original: r.key }} first={i === 0} last={i === doc.regions.length - 1} label={r.name} />}
          >
            {waiting.length > 0 && (
              <Notice tone="warn">
                No broadcast yet, so {waiting.length} event(s) that would go live can&apos;t:{" "}
                {waiting.map((e) => e.title).join(", ")}.
              </Notice>
            )}
            <RegionForm region={r} />
            <div className="mt-4 flex flex-col gap-3">
              {r.broadcasts.map((b, j) => (
                <div key={b.liveKey} className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                  <div className="mb-3 flex items-center justify-between">
                    <p className="text-sm">
                      <span className="font-medium">
                        {r.name} broadcast{b.suffix}
                      </span>{" "}
                      <span className="text-zinc-500">
                        · {b.channels.join(", ")} ·{" "}
                        {b.relaySearch ? (
                          <>on {carriedBy(b.liveKey).join(", ") || "no channel yet"}</>
                        ) : (
                          <span className="text-amber-700 dark:text-amber-400">no relay search yet</span>
                        )}
                      </span>
                    </p>
                    <MoveButtons
                      action={moveBroadcast}
                      hidden={{ region: r.key, original: b.liveKey }}
                      first={j === 0}
                      last={j === r.broadcasts.length - 1}
                      label={b.liveKey}
                    />
                  </div>
                  <FeedForm action={saveBroadcast} hidden={{ region: r.key }} feed={b} />
                  <RelayHelp
                    feed={b}
                    settings={doc.settings}
                    allFeeds={allFeeds(doc)}
                    suggestedTitle={`VCT ${r.name}${suffixWords(b.suffix)}`}
                    back="/regions"
                  />
                  <form action={deleteBroadcast} className="mt-2">
                    <Hidden name="region" value={r.key} />
                    <Hidden name="original" value={b.liveKey} />
                    <Submit tone="danger">Delete broadcast</Submit>
                  </form>
                </div>
              ))}
              <details className="rounded-lg border border-dashed border-zinc-300 p-4 dark:border-zinc-700">
                <summary className="cursor-pointer text-sm font-medium">Add a broadcast to {r.name}</summary>
                <div className="mt-3">
                  <FeedForm action={saveBroadcast} hidden={{ region: r.key }} />
                </div>
              </details>
            </div>
            <form action={deleteRegion} className="mt-4 border-t border-zinc-200 pt-3 dark:border-zinc-800">
              <Hidden name="original" value={r.key} />
              <Submit tone="danger">Delete region</Submit>
            </form>
          </Section>
        );
      })}
      <Section title="Add a region">
        <RegionForm />
      </Section>
    </>
  );
}

function RegionForm({ region }: { region?: RegionConfig }) {
  return (
    <form action={saveRegion} className="flex flex-col gap-3">
      <Hidden name="original" value={region?.key ?? ""} />
      <Grid cols={4}>
        <Field label="Key" name="key" defaultValue={region?.key} mono placeholder="emea" />
        <Field label="Name" name="name" defaultValue={region?.name} placeholder="EMEA" />
        <Field label="Rank" name="rank" type="number" min={0} defaultValue={region?.rank} hint="0 = above all" />
        <Field label="Title pattern" name="pattern" defaultValue={region?.pattern} mono placeholder="\bEMEA\b" />
      </Grid>
      <div>
        <Submit tone={region ? "quiet" : "primary"}>{region ? "Save region" : "Add region"}</Submit>
      </div>
    </form>
  );
}

/** " · Alt" → " Alt", for a file title. */
const suffixWords = (suffix: string) => {
  const w = suffix.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return w ? ` ${w}` : "";
};
