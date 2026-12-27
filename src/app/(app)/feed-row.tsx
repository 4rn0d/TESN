import type { ReactNode } from "react";
import { Badge, ListRow } from "@/app/ui";
import { relayState, type FeedEntry } from "./feeds";

/** A broadcast or extra feed in a list, leading to its own page. */
export function FeedRow({ entry, channels, aside }: { entry: FeedEntry; channels: string[]; aside?: ReactNode }) {
  const relay = relayState(entry.feed);
  return (
    <ListRow
      href={`/broadcasts/${entry.feed.liveKey}`}
      title={entry.title}
      meta={entry.feed.channels.join(" · ")}
      badges={
        <>
          <Badge tone={relay.tone}>{relay.label}</Badge>
          {channels.length > 0 ? <Badge>on {channels.join(", ")}</Badge> : <Badge>not on a channel</Badge>}
        </>
      }
      aside={aside}
    />
  );
}
