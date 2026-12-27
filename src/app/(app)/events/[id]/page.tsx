import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { clearOverride, saveExtraFeed, saveOverride } from "@/config/actions";
import { loadConfig } from "@/config/store";
import { classify } from "@/events/classify";
import { cachedEvents } from "@/events/discover";
import { Badge, Check, Code, DangerZone, Disclosure, Facts, Field, Flash, Grid, Hidden, List, Loading, Notice, Page, Section, Select, Submit } from "@/app/ui";
import { FeedForm } from "@/app/(app)/feed-form";
import { FeedRow } from "@/app/(app)/feed-row";
import { carriedBy, feedEntries } from "@/app/(app)/feeds";

export default function EventPage(props: PageProps<"/events/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body({ params, searchParams }: PageProps<"/events/[id]">) {
  await requireUser();
  const [{ id: raw }, { saved, error }] = await Promise.all([params, searchParams]);
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) notFound();

  const doc = loadConfig();
  const listed = cachedEvents().filter((e) => e.id === id);
  const o = doc.eventOverrides.find((x) => x.vlrEventId === id);
  // what the rules alone decide, and what applies with the override
  const auto = classify(listed, { ...doc, eventOverrides: [] })[0];
  const now = classify(listed, doc).find((e) => e.vlrEventId === id);
  const extra = feedEntries(doc).filter((e) => e.owner.kind === "event" && e.owner.override.vlrEventId === id);

  return (
    <Page
      title={now?.title ?? `vlr event ${id}`}
      back={{ href: "/events", label: "Events" }}
      badges={
        <>
          <Badge tone={now?.live ? "ok" : now?.included ? "warn" : "muted"}>{now?.live ? "live" : "not live"}</Badge>
          {o && <Badge tone="info">override</Badge>}
        </>
      }
      intro={
        <>
          vlr.gg event <Code>{id}</Code>
          {now?.url && (
            <>
              {" "}
              ·{" "}
              <a href={now.url} className="underline" target="_blank" rel="noreferrer">
                open on vlr.gg
              </a>
            </>
          )}
        </>
      }
    >
      <Flash saved={saved} error={error} />
      {listed.length === 0 && (
        <Notice tone="warn">
          vlrggapi doesn&apos;t list this event right now. An override still applies if it comes back, or if the planner
          is pointed at it.
        </Notice>
      )}

      <Section title="Decision">
        <Facts
          items={[
            ["Result", <span key="r" className={now?.live ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>{now?.reason ?? "—"}</span>],
            ["vlr title", now?.vlrTitle ?? "—"],
            ["Tier", <>{now?.tier ? `T${now.tier}` : "—"} <span className="text-zinc-500">({now?.tierSource ?? "—"})</span></>],
            ["Region", <>{now?.scopeName ?? "—"} <span className="text-zinc-500">({now?.regionSource ?? "—"})</span></>],
            [
              "Feeds",
              now?.feeds.length ? (
                <span className="flex flex-wrap gap-x-3 gap-y-1">
                  {now.feeds.map((f) => (
                    <Link key={f.liveKey} href={`/broadcasts/${f.liveKey}`} className="underline">
                      {f.liveKey}
                      <span className="text-zinc-500">
                        {" "}
                        → {carriedBy(doc, f.liveKey).map((c) => c.number).join(", ") || "no channel"}
                      </span>
                    </Link>
                  ))}
                </span>
              ) : (
                "none"
              ),
            ],
          ]}
        />
      </Section>

      <Section
        title="Override"
        intro={`Leave a field empty to keep the automatic value${auto ? ` (rules say: ${auto.tier ? `T${auto.tier}` : "no tier"}, ${auto.regionName ?? "no region"}, "${auto.title}")` : ""}.`}
      >
        <form action={saveOverride} className="flex flex-col gap-3">
          <Hidden name="event" value={id} />
          <Grid cols={3}>
            <Field label="Block title" name="title" required={false} defaultValue={o?.title} placeholder={auto?.title} />
            <Select
              label="Tier"
              name="tier"
              defaultValue={o?.tier ? String(o.tier) : ""}
              options={[{ value: "", label: "Automatic" }, ...[1, 2, 3, 4, 5].map((t) => ({ value: String(t), label: `T${t}` }))]}
            />
            <Select
              label="Region"
              name="region"
              defaultValue={o?.region ?? ""}
              options={[{ value: "", label: "Automatic" }, ...doc.regions.map((r) => ({ value: r.key, label: r.name }))]}
            />
          </Grid>
          <Check name="ignore" label="Ignore this event (never live)" defaultChecked={o?.ignore} />
          <div className="flex gap-2">
            <Submit>Save override</Submit>
          </div>
        </form>
      </Section>

      <Section
        title="Extra feeds"
        intro="Only for this event, after its region's broadcasts, e.g. a partner co-broadcast official for this event only."
      >
        <div className="flex flex-col gap-3">
          <List empty="None.">
            {extra.map((e) => (
              <FeedRow key={e.feed.liveKey} entry={e} channels={carriedBy(doc, e.feed.liveKey).map((c) => c.number)} />
            ))}
          </List>
          <List>
            <Disclosure title="Add an extra feed">
              <FeedForm action={saveExtraFeed} hidden={{ event: id }} noun="feed" relayPlaceholder='library_id:<remote streams library> AND title:"Partner Feed"' />
            </Disclosure>
          </List>
        </div>
      </Section>

      {o && (
        <DangerZone>
          <form action={clearOverride}>
            <Hidden name="event" value={id} />
            <Submit tone="danger">Back to automatic</Submit>
          </form>
          <span className="text-sm text-zinc-500">Removes the override and its extra feeds.</span>
        </DangerZone>
      )}
    </Page>
  );
}
