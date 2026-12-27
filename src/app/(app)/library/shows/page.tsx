import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { poolKeyOf } from "@/config/pools";
import { deleteShow, saveLiveShows, saveShow } from "@/config/actions";
import { formatRundown, RUNDOWN_HELP } from "@/config/rundown";
import { TEAMS_PLACEHOLDER, type ConfigDoc, type ShowConfig } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { Badge, Code, Disclosure, Field, Flash, Grid, Hidden, List, Loading, Page, Section, Select, Submit, TextArea } from "@/app/ui";
import { LIBRARY_TABS } from "@/app/(app)/sections";

const ENDINGS = [
  { value: "ads", label: "Ads until the end" },
  { value: "cut", label: "Cut the last item at the end" },
  { value: "bumper", label: "Ads, then a bumper at the end" },
  { value: "overrun", label: "Overrun: end after the last item" },
];
const BETWEEN = [
  { value: "none", label: "No breaks" },
  { value: "items", label: "Between every item" },
  { value: "segments", label: "Between segments only" },
];
const WHEN = [
  { value: "always", label: "Always" },
  { value: "matchesToday", label: "Matches today" },
  { value: "matchesYesterday", label: "Matches yesterday" },
  { value: "liveToday", label: "A live block today" },
  { value: "poolHasItems", label: "Its pools have items (checked by ErsatzTV)" },
];

export default function ShowsPage({ searchParams }: PageProps<"/library/shows">) {
  return (
    <Page
      title="Library"
      tabs={LIBRARY_TABS}
      intro={
        <>
          A show is one guide entry with its own rundown and ad breaks (Settings → Filler). To air one, name its key
          as a daypart&apos;s pool or an anchored show on a channel, or pick it below for the time around live
          blocks. Segments draw from the airing channel&apos;s pools. A pool whose query has{" "}
          <Code>{TEAMS_PLACEHOLDER}</Code> gets that day&apos;s teams (shows only).
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

/** Where a show airs, for its badges. */
function usesOf(doc: ConfigDoc, key: string) {
  return [
    ...doc.channels.flatMap((c) => [
      ...c.dayparts.filter((d) => d.pool === key).map((d) => `${c.number} ${d.label}`),
      ...c.anchoredShows.filter((a) => a.pool === key).map((a) => `${c.number} at ${a.time}`),
    ]),
    ...(["pregame", "recap", "postgame"] as const).filter((k) => doc.liveShows[k] === key).map((k) => k),
    ...doc.shows.filter((s) => s.otherwise === key).map((s) => `instead of ${s.key}`),
  ];
}

async function Body({ searchParams }: Pick<PageProps<"/library/shows">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();
  const keys = doc.shows.map((s) => s.key);
  const pools = [...new Set([...doc.pools.map((p) => p.key), ...doc.channels.flatMap((c) => c.pools.map(poolKeyOf))])].sort();
  const ls = doc.liveShows;

  return (
    <>
      <Flash saved={saved} error={error} />
      <Section
        title="Around live blocks"
        intro="Pre-game ends at a live block's start (not for a resumed block); the recap follows live coverage (Timing → recap minutes); post-game fills the rest of a slot whose broadcast ended early, under the block's guide entry."
      >
        <form action={saveLiveShows} className="flex flex-col gap-3">
          <Grid cols={4}>
            <Select label="Pre-game" name="pregame" options={[{ value: "", label: "None" }, ...keys]} defaultValue={ls.pregame ?? ""} />
            <Field label="Pre-game minutes" name="pregameMinutes" type="number" min={5} max={180} defaultValue={ls.pregameMinutes} />
            <Select label="Recap" name="recap" options={[{ value: "", label: "None" }, ...keys]} defaultValue={ls.recap ?? ""} />
            <Select label="Post-game" name="postgame" options={keys} defaultValue={ls.postgame} />
          </Grid>
          <div>
            <Submit>Save</Submit>
          </div>
        </form>
      </Section>

      <Section title="Custom shows">
        <List>
          {doc.shows.map((s) => {
            const uses = usesOf(doc, s.key);
            return (
              <Disclosure
                key={s.key}
                title={
                  <>
                    {s.title} <span className="font-mono text-xs text-zinc-500">{s.key}</span>
                  </>
                }
                meta={<span className="font-mono text-xs">{s.rundown.map((r) => `${r.pool} ${r.mode}`).join(" → ")}</span>}
                badges={
                  <>
                    {s.when !== "always" && <Badge tone="info">{WHEN.find((w) => w.value === s.when)?.label}</Badge>}
                    {uses.length ? <Badge tone="ok">{uses.join(", ")}</Badge> : <Badge tone="warn">not placed</Badge>}
                  </>
                }
              >
                <ShowForm show={s} keys={keys} pools={pools} presets={doc.graphics.map((g) => g.name)} />
                <form action={deleteShow} className="mt-3">
                  <Hidden name="original" value={s.key} />
                  <Submit tone="danger">Delete show</Submit>
                </form>
              </Disclosure>
            );
          })}
          <Disclosure title="Add a show">
            <ShowForm keys={keys} pools={pools} presets={doc.graphics.map((g) => g.name)} />
          </Disclosure>
        </List>
      </Section>
    </>
  );
}

function ShowForm({ show, keys, pools, presets }: { show?: ShowConfig; keys: string[]; pools: string[]; presets: string[] }) {
  const others = keys.filter((k) => k !== show?.key);
  return (
    <form action={saveShow} className="flex flex-col gap-3">
      <Hidden name="original" value={show?.key ?? ""} />
      <Grid cols={3}>
        <Field label="Key" name="key" mono defaultValue={show?.key} placeholder="YESTERDAYS_GAMES" />
        <Field label="Guide title" name="title" defaultValue={show?.title} placeholder="Yesterday's Games" hint="{date} {teams} {block}" />
        <Field label="Length when anchored (min)" name="minutes" type="number" min={1} defaultValue={show?.minutes ?? 60} />
      </Grid>
      <TextArea
        label="Guide description"
        name="description"
        rows={2}
        defaultValue={show?.description}
        hint="{date} {teams} {matches} (today's, team names and times only) {matchesYesterday} {block}"
      />
      <Field
        label="Guide categories"
        name="categories"
        required={false}
        defaultValue={show?.categories.join(", ")}
        placeholder="Sports, Esports"
        hint="Comma-separated."
      />
      <TextArea
        label="Rundown"
        name="rundown"
        rows={4}
        required
        defaultValue={show ? formatRundown(show.rundown) : ""}
        hint={
          <>
            {RUNDOWN_HELP}. Pools: <span className="font-mono">{pools.join(" ")}</span> (a shared pool is added to the channels that air the show; a channel-only pool must be on that channel).
          </>
        }
      />
      <Grid cols={3}>
        <Select label="Ad breaks" name="between" options={BETWEEN} defaultValue={show?.breaks.between ?? "none"} />
        <Field label="Each break at least (s)" name="minSeconds" type="number" min={0} defaultValue={show?.breaks.minSeconds ?? 60} />
        <Field label="Each break at most (s)" name="maxSeconds" type="number" min={0} defaultValue={show?.breaks.maxSeconds ?? 90} />
      </Grid>
      <Grid cols={3}>
        <Select label="Ending" name="ending" options={ENDINGS} defaultValue={show?.ending ?? "ads"} />
        <Select label="Bumper pool" name="bumperPool" options={[{ value: "", label: "None" }, ...pools]} defaultValue={show?.bumperPool ?? ""} />
        <Select
          label="Graphics"
          name="graphics"
          options={[{ value: "", label: "None" }, ...presets]}
          defaultValue={show?.graphics ?? ""}
        />
      </Grid>
      <Grid cols={2}>
        <Select label="Airs when" name="when" options={WHEN} defaultValue={show?.when ?? "always"} />
        <Select
          label="Otherwise, air"
          name="otherwise"
          options={[{ value: "", label: "The placement's pool" }, ...others]}
          defaultValue={show?.otherwise ?? ""}
        />
      </Grid>
      <div>
        <Submit tone={show ? "quiet" : "primary"}>{show ? "Save show" : "Add show"}</Submit>
      </div>
    </form>
  );
}
