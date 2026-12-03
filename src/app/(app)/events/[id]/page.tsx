import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { clearOverride, deleteExtraFeed, saveExtraFeed, saveOverride } from "@/config/actions";
import { allFeeds } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { classify } from "@/events/classify";
import { cachedEvents } from "@/events/discover";
import { Check, Code, Field, Flash, Grid, Hidden, Loading, Notice, Page, Section, Select, Submit } from "../../../ui";
import { FeedForm } from "../../feed-form";
import { RelayHelp } from "../../relay-help";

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
  const carriedBy = (key: string) => doc.channels.filter((c) => c.liveKeys.includes(key)).map((c) => c.number);

  return (
    <Page
      title={now?.title ?? `vlr event ${id}`}
      intro={
        <>
          <Link href="/events" className="hover:underline">
            ← Events
          </Link>{" "}
          · vlr.gg event <Code>{id}</Code>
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
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
          <dt className="text-zinc-500">vlr title</dt>
          <dd>{now?.vlrTitle ?? "—"}</dd>
          <dt className="text-zinc-500">Tier</dt>
          <dd>
            {now?.tier ? `T${now.tier}` : "—"} <span className="text-zinc-500">({now?.tierSource ?? "—"})</span>
          </dd>
          <dt className="text-zinc-500">Region</dt>
          <dd>
            {now?.regionName ?? "—"} <span className="text-zinc-500">({now?.regionSource ?? "—"})</span>
          </dd>
          <dt className="text-zinc-500">Feeds</dt>
          <dd className="font-mono text-xs">
            {now?.feeds.length
              ? now.feeds.map((f) => `${f.liveKey} → ${carriedBy(f.liveKey).join(", ") || "no channel"}`).join(" · ")
              : "none"}
          </dd>
          <dt className="text-zinc-500">Result</dt>
          <dd className={now?.live ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>
            {now?.reason ?? "—"}
          </dd>
        </dl>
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
        {o && (
          <form action={clearOverride} className="mt-3 border-t border-zinc-200 pt-3 dark:border-zinc-800">
            <Hidden name="event" value={id} />
            <Submit tone="danger">Back to automatic (remove override and extra feeds)</Submit>
          </form>
        )}
      </Section>

      <Section
        title="Extra feeds for this event"
        intro="Only for this event, after its region's broadcasts, e.g. a partner co-broadcast that is official for this event only."
      >
        <div className="flex flex-col gap-4">
          {o?.extraFeeds.map((f) => (
            <div key={f.liveKey} className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
              <FeedForm action={saveExtraFeed} hidden={{ event: id }} feed={f} noun="feed" />
              <RelayHelp
                feed={f}
                settings={doc.settings}
                allFeeds={allFeeds(doc)}
                suggestedTitle={`${f.suffix.replace(/[^\p{L}\p{N}]+/gu, " ").trim() || `Event ${id}`} Feed`}
                back={`/events/${id}`}
              />
              <form action={deleteExtraFeed} className="mt-2">
                <Hidden name="event" value={id} />
                <Hidden name="original" value={f.liveKey} />
                <Submit tone="danger">Delete feed</Submit>
              </form>
            </div>
          ))}
          <div className="rounded-lg border border-dashed border-zinc-300 p-4 dark:border-zinc-700">
            <p className="mb-2 text-sm font-medium">Add an extra feed</p>
            <FeedForm action={saveExtraFeed} hidden={{ event: id }} noun="feed" relayPlaceholder='library_id:24 AND title:"Red Bull Feed"' />
          </div>
        </div>
      </Section>
    </Page>
  );
}
