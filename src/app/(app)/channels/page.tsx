import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { addChannel } from "@/config/actions";
import { ROLE_OPTIONS } from "@/config/labels";
import { loadConfig } from "@/config/store";
import { Badge, Disclosure, Field, Flash, Grid, List, ListRow, Loading, Page, Select, Submit } from "../../ui";

export default function ChannelsPage({ searchParams }: PageProps<"/channels">) {
  return (
    <Page title="Channels" intro="The ErsatzTV channels TESN plans. Open one for its live broadcasts, day grid and pools.">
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
      <List empty="No channels yet.">
        {doc.channels.map((c) => (
          <ListRow
            key={c.number}
            href={`/channels/${c.number}`}
            title={`${c.number} · ${c.name}`}
            meta={`${c.liveKeys.length} live broadcast(s) · ${c.dayparts.length} dayparts · ${c.pools.length} pools · ${c.anchoredShows.length} anchored show(s)`}
            badges={
              <>
                <Badge>{c.role === "vct" ? "VCT channel" : "Main Event"}</Badge>
                {c.liveKeys.length === 0 && <Badge tone="warn">no live broadcast</Badge>}
                {c.dayparts.length === 0 && <Badge tone="warn">empty day grid</Badge>}
              </>
            }
          />
        ))}
      </List>
      <List>
        <Disclosure title="Add a channel" open={doc.channels.length === 0}>
          <form action={addChannel} className="flex flex-col gap-3">
            <Grid cols={3}>
              <Field label="Number" name="number" placeholder="100" hint="The ErsatzTV channel number" />
              <Field label="Name" name="name" placeholder="My channel" />
              <Select label="Role" name="role" options={ROLE_OPTIONS} />
            </Grid>
            <div>
              <Submit>Add channel</Submit>
            </div>
          </form>
        </Disclosure>
      </List>
    </>
  );
}
