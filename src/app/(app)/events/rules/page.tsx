import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteTierRule, moveTierRule, saveClassification, saveTierRule } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { Badge, Code, Disclosure, Field, Flash, Grid, Hidden, List, Loading, Page, Section, Select, Submit } from "@/app/ui";
import { EVENTS_TABS } from "@/app/(app)/sections";
import { MoveButtons } from "@/app/(app)/feed-form";

const TIER_OPTIONS = [1, 2, 3, 4, 5].map((t) => ({
  value: String(t),
  label: `T${t} · ${["Champions", "Masters", "Kickoff / Cups", "Closed qualifiers", "Open qualifiers"][t - 1]}`,
}));

export default function RulesPage({ searchParams }: PageProps<"/events/rules">) {
  return (
    <Page
      title="Events"
      tabs={EVENTS_TABS}
      intro={
        <>
          How a vlr event title becomes a tier. Patterns are regular expressions, case-insensitive; <Code>\b</Code>{" "}
          marks a word boundary (so <Code>\bChampions\b</Code> doesn&apos;t match &quot;Championship&quot;). Regions
          are matched the same way, under <Link href="/broadcasts" className="underline">Broadcasts</Link>.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/events/rules">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const { classification: c } = loadConfig();
  const { events } = await resolveEvents();
  const matches = (pattern: string) => {
    const re = new RegExp(pattern, "i");
    return events.filter((e) => e.included && re.test(e.vlrTitle)).length;
  };

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section title="Scope and live cut-off">
        <form action={saveClassification} className="flex flex-col gap-3">
          <Grid cols={3}>
            <Field
              label="Only consider titles matching"
              name="include"
              defaultValue={c.include}
              mono
              className="sm:col-span-2"
              hint={`${events.filter((e) => e.included).length} of ${events.length} current events match`}
            />
            <Select
              label="Live from tier"
              name="minLiveTier"
              defaultValue={String(c.minLiveTier)}
              options={TIER_OPTIONS.map((o) => ({ ...o, label: `${o.label} and up` }))}
            />
          </Grid>
          <div>
            <Submit>Save</Submit>
          </div>
        </form>
      </Section>

      <Section title="Tier rules" intro="Checked top to bottom; the first pattern that matches the title gives the tier. Put specific rules first.">
        <List>
          {c.tierRules.map((r, i) => (
            <div key={`${i}-${r.pattern}`} className="flex items-center">
              <div className="min-w-0 flex-1">
                <Disclosure
                  title={
                    <>
                      <span className="mr-2 text-zinc-400 tabular-nums">{i + 1}.</span>
                      <span className="font-mono text-sm">{r.pattern}</span>
                    </>
                  }
                  badges={
                    <>
                      <Badge tone="info">T{r.tier}</Badge>
                      <Badge>{matches(r.pattern)} event(s)</Badge>
                    </>
                  }
                >
                  <form action={saveTierRule} className="flex flex-col gap-3">
                    <Hidden name="index" value={i} />
                    <Grid cols={3}>
                      <Field label="Pattern" name="pattern" defaultValue={r.pattern} mono className="sm:col-span-2" />
                      <Select label="Tier" name="tier" defaultValue={String(r.tier)} options={TIER_OPTIONS} />
                    </Grid>
                    <div className="flex gap-2">
                      <Submit tone="quiet">Save rule</Submit>
                    </div>
                  </form>
                  <form action={deleteTierRule} className="mt-3">
                    <Hidden name="index" value={i} />
                    <Submit tone="danger">Delete rule</Submit>
                  </form>
                </Disclosure>
              </div>
              <div className="px-2">
                <MoveButtons
                  action={moveTierRule}
                  hidden={{ index: i }}
                  first={i === 0}
                  last={i === c.tierRules.length - 1}
                  label={`rule ${i + 1}`}
                />
              </div>
            </div>
          ))}
          <Disclosure title="Add a rule">
            <form action={saveTierRule} className="flex flex-col gap-3">
              <Hidden name="index" value="" />
              <Grid cols={3}>
                <Field label="Pattern" name="pattern" mono className="sm:col-span-2" placeholder="Game Changers" />
                <Select label="Tier" name="tier" defaultValue="5" options={TIER_OPTIONS} />
              </Grid>
              <div>
                <Submit>Add rule</Submit>
              </div>
            </form>
          </Disclosure>
        </List>
      </Section>

      <p className="text-sm text-zinc-500">
        See the result for every current event on <Link href="/events?all=1" className="underline">Events</Link>.
      </p>
    </>
  );
}
