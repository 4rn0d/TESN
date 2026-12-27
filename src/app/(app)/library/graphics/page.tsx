import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { deleteGraphics, saveGraphics } from "@/config/actions";
import { GRAPHICS_WHEN_OPTIONS } from "@/config/labels";
import type { GraphicsConfig } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { Badge, Code, Disclosure, Field, Flash, Grid, Hidden, List, Loading, Page, Select, Submit, TextArea } from "@/app/ui";
import { LIBRARY_TABS } from "@/app/(app)/sections";

export default function GraphicsPage({ searchParams }: PageProps<"/library/graphics">) {
  return (
    <Page
      title="Library"
      tabs={LIBRARY_TABS}
      intro={
        <>
          On-screen graphics turned on by the planner, e.g. the Post Game results bar. Element files are ErsatzTV
          graphics elements under <Code>config/templates/graphics-elements/</Code>. TESN Control doesn&apos;t write
          those files yet; this stores what to turn on and with which variables.
        </>
      }
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/library/graphics">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();

  return (
    <>
      <Flash saved={saved} error={error} />
      <List>
        {doc.graphics.map((g) => (
          <Disclosure
            key={g.name}
            title={g.name}
            meta={<span className="font-mono text-xs">{g.elements.join(" · ")}</span>}
            badges={<Badge>{GRAPHICS_WHEN_OPTIONS.find((o) => o.value === g.when)?.label ?? g.when}</Badge>}
          >
            <GraphicsForm preset={g} />
            <form action={deleteGraphics} className="mt-3">
              <Hidden name="original" value={g.name} />
              <Submit tone="danger">Delete preset</Submit>
            </form>
          </Disclosure>
        ))}
        <Disclosure title="Add a preset" open={doc.graphics.length === 0}>
          <GraphicsForm />
        </Disclosure>
      </List>
    </>
  );
}

function GraphicsForm({ preset }: { preset?: GraphicsConfig }) {
  return (
    <form action={saveGraphics} className="flex flex-col gap-3">
      <Hidden name="original" value={preset?.name ?? ""} />
      <Grid cols={2}>
        <Field label="Name" name="name" defaultValue={preset?.name} placeholder="Post Game results" />
        <Select label="On air" name="when" options={GRAPHICS_WHEN_OPTIONS} defaultValue={preset?.when} />
      </Grid>
      <TextArea
        label="Element files, one per line"
        name="elements"
        rows={3}
        defaultValue={preset?.elements.join("\n")}
        hint={<>e.g. <Code>image/results_bar.yml</Code></>}
      />
      <Grid cols={2}>
        <TextArea
          label="Variables (JSON)"
          name="variables"
          rows={4}
          defaultValue={JSON.stringify(preset?.variables ?? {}, null, 2)}
          hint="Passed to the elements; the planner adds live values (e.g. results)."
        />
        <TextArea
          label="Options (JSON)"
          name="options"
          rows={4}
          defaultValue={JSON.stringify(preset?.options ?? {}, null, 2)}
          hint="Preset behaviour, e.g. maxResults, separator, maxRefresh."
        />
      </Grid>
      <div>
        <Submit tone={preset ? "quiet" : "primary"}>{preset ? "Save preset" : "Add preset"}</Submit>
      </div>
    </form>
  );
}
