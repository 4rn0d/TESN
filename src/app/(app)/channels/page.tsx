import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { addChannel } from "@/config/actions";
import { ROLE_OPTIONS } from "@/config/labels";
import { loadConfig } from "@/config/store";
import { Field, Flash, Grid, Loading, Page, Section, Select, Submit } from "../../ui";

export default function ChannelsPage({ searchParams }: PageProps<"/channels">) {
  return (
    <Page title="Channels" intro="ErsatzTV channels TESN plans. Each has its own content pools and day grid.">
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/channels">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const doc = loadConfig();

  return (
    <>
      <Flash saved={saved} error={error} />
      <div className="grid gap-3 sm:grid-cols-2">
        {doc.channels.map((c) => (
          <Link
            key={c.number}
            href={`/channels/${c.number}`}
            className="rounded-xl border border-zinc-200 bg-white p-4 hover:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950"
          >
            <p className="font-semibold">
              {c.number} · {c.name}
            </p>
            <p className="mt-1 text-sm text-zinc-500">
              {c.role === "vct" ? "VCT channel" : "Main Event"} · feeds {c.liveKeys.join(", ") || "none"}
            </p>
            <p className="text-sm text-zinc-500">
              {c.pools.length} pools · {c.dayparts.length} dayparts · {c.anchoredShows.length} anchored show(s)
            </p>
          </Link>
        ))}
      </div>

      <Section title="Add a channel" intro="Use the ErsatzTV channel number.">
        <form action={addChannel} className="flex flex-col gap-3">
          <Grid cols={3}>
            <Field label="Number" name="number" placeholder="199" />
            <Field label="Name" name="name" placeholder="TESN Lab" />
            <Select label="Role" name="role" options={ROLE_OPTIONS} />
          </Grid>
          <div>
            <Submit>Add channel</Submit>
          </div>
        </form>
      </Section>
    </>
  );
}
