import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteTierRule, moveTierRule, saveClassification, saveTierRule } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { Code, Field, Flash, Grid, Hidden, Loading, Page, Section, Select, Submit } from "../../ui";
import { MoveButtons } from "../feed-form";

const TIER_OPTIONS = [1, 2, 3, 4, 5].map((t) => ({
  value: String(t),
  label: `T${t} · ${["Champions", "Masters", "Kickoff / Cups", "Closed qualifiers", "Open qualifiers"][t - 1]}`,
}));

export default function RulesPage({ searchParams }: PageProps<"/rules">) {
  return (
    <Page
      title="Classification rules"
      intro={
        <>
          How a vlr event title becomes a tier. Patterns are regular expressions, case-insensitive; <Code>\b</Code>{" "}
          marks a word boundary (so <Code>\bChampions\b</Code> doesn&apos;t match &quot;Championship&quot;). Regions
          are matched the same way, under <Link href="/regions" className="underline">Regions</Link>.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/rules">, "searchParams">) {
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
        <div className="flex flex-col gap-2">
          {c.tierRules.map((r, i) => (
            <div key={`${i}-${r.pattern}`} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <span className="w-6 pb-2 text-right text-sm text-zinc-500">{i + 1}.</span>
              <form action={saveTierRule} className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-end">
                <Hidden name="index" value={i} />
                <Field label="Pattern" name="pattern" defaultValue={r.pattern} mono className="flex-1" hint={`${matches(r.pattern)} current event(s)`} />
                <Select label="Tier" name="tier" defaultValue={String(r.tier)} options={TIER_OPTIONS} />
                <div className="pb-5">
                  <Submit tone="quiet">Save</Submit>
                </div>
              </form>
              <div className="flex items-center gap-1 pb-5">
                <MoveButtons
                  action={moveTierRule}
                  hidden={{ index: i }}
                  first={i === 0}
                  last={i === c.tierRules.length - 1}
                  label={`rule ${i + 1}`}
                />
                <form action={deleteTierRule}>
                  <Hidden name="index" value={i} />
                  <Submit tone="danger">Delete</Submit>
                </form>
              </div>
            </div>
          ))}
          <form action={saveTierRule} className="mt-2 flex flex-col gap-2 border-t border-dashed border-zinc-300 pt-3 sm:flex-row sm:items-end dark:border-zinc-700">
            <Hidden name="index" value="" />
            <Field label="New rule pattern" name="pattern" mono className="flex-1" placeholder="Game Changers" />
            <Select label="Tier" name="tier" defaultValue="5" options={TIER_OPTIONS} />
            <div>
              <Submit>Add rule</Submit>
            </div>
          </form>
        </div>
      </Section>

      <p className="text-sm text-zinc-500">
        See the result for every current event on <Link href="/events?all=1" className="underline">Events</Link>.
      </p>
    </>
  );
}
