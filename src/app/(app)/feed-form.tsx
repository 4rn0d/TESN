import type { FeedConfig } from "@/config/schema";
import { Code, Field, Grid, Hidden, Submit, TextArea } from "@/app/ui";

type Action = (f: FormData) => Promise<void>;

/** Add or edit one live feed. `hidden` carries the owner (region key or event id). */
export function FeedForm({
  action,
  hidden,
  feed,
  relayPlaceholder = 'library_id:<remote streams library> AND title:"VCT EMEA"',
  noun = "broadcast",
}: {
  action: Action;
  hidden: Record<string, string | number>;
  feed?: FeedConfig;
  relayPlaceholder?: string;
  noun?: string;
}) {
  return (
    <form action={action} className="flex flex-col gap-3">
      {Object.entries(hidden).map(([k, v]) => (
        <Hidden key={k} name={k} value={v} />
      ))}
      <Hidden name="original" value={feed?.liveKey ?? ""} />
      <TextArea
        label="Official channels, one per line"
        name="channels"
        required
        rows={2}
        defaultValue={feed?.channels.join("\n")}
        hint={
          <>
            A match airs on this feed when its vlr stream list has one of these, e.g.{" "}
            <Code>twitch.tv/valorant_emea</Code>, <Code>youtube.com/@vctemea</Code>. <Code>*</Code> = any other known
            stream (catch-all).
          </>
        }
      />
      <Field
        label="ErsatzTV relay search"
        name="relaySearch"
        required={false}
        defaultValue={feed?.relaySearch}
        mono
        placeholder={relayPlaceholder}
        hint="The search that finds this broadcast's Dispatcharr relay (its remote-stream YAML) in ErsatzTV. Needed before a channel can carry it."
      />
      <Grid cols={3}>
        <Field
          label="Twitch channel to watch"
          name="twitch"
          required={false}
          defaultValue={feed?.twitch}
          mono
          placeholder="valorant_emea"
          hint="Ends the block when it goes offline"
        />
        <Field
          label="Title suffix"
          name="suffix"
          required={false}
          defaultValue={feed?.suffix}
          placeholder=" · Partner"
          hint="Added to the event title in the guide. Spaces count."
        />
        <Field label="Language" name="language" defaultValue={feed?.language ?? "en"} hint="Only English feeds go live" />
      </Grid>
      <details className="text-sm">
        <summary className="cursor-pointer text-zinc-500">Advanced</summary>
        <div className="mt-3">
          <Grid cols={2}>
            <Field
              label="Live key"
              name="liveKey"
              required={false}
              defaultValue={feed?.liveKey}
              mono
              placeholder="generated, e.g. LIVE_EMEA"
              hint="Internal name the relay is declared under in ErsatzTV. Leave empty to generate."
            />
            <Field label="Dispatcharr channel UUID" name="dispatcharrUuid" required={false} defaultValue={feed?.dispatcharrUuid} mono hint="Set by “Write remote stream” below" />
          </Grid>
        </div>
      </details>
      <div>
        <Submit tone={feed ? "quiet" : "primary"}>{feed ? `Save ${noun}` : `Add ${noun}`}</Submit>
      </div>
    </form>
  );
}

/** ↑ / ↓ buttons posting `original` + `dir` (plus owner fields) to a move action. */
export function MoveButtons({
  action,
  hidden,
  first,
  last,
  label,
}: {
  action: Action;
  hidden: Record<string, string | number>;
  first: boolean;
  last: boolean;
  label: string;
}) {
  return (
    <div className="flex gap-1">
      {(["up", "down"] as const).map((dir) => (
        <form key={dir} action={action}>
          {Object.entries(hidden).map(([k, v]) => (
            <Hidden key={k} name={k} value={v} />
          ))}
          <Hidden name="dir" value={dir} />
          <button
            type="submit"
            disabled={dir === "up" ? first : last}
            className="rounded px-2 text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:hover:bg-zinc-900"
            aria-label={`Move ${label} ${dir}`}
          >
            {dir === "up" ? "↑" : "↓"}
          </button>
        </form>
      ))}
    </div>
  );
}
