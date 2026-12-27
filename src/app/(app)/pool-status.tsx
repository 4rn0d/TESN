import type { PoolStatus } from "@/db/schema";
import { renderedChannels } from "@/runtime/plan-service";
import { Badge } from "@/app/ui";

export type ChannelPoolStatus = { status: PoolStatus; at: string };

/**
 * What each channel's renderer found in its pools at its last build (renderers
 * that report it), by channel number then pool key. A {teams} pool is declared
 * per day (KEY@YYYY-MM-DD): it counts as having items when any day's copy does.
 */
export function loadPoolStatus(): Map<string, Map<string, ChannelPoolStatus>> {
  const out = new Map<string, Map<string, ChannelPoolStatus>>();
  for (const row of renderedChannels()) {
    if (!row.poolStatus) continue;
    const byKey = new Map<string, ChannelPoolStatus>();
    const rank = { ok: 2, empty: 1, failed: 0 } as const;
    for (const [declared, status] of Object.entries(row.poolStatus)) {
      const key = declared.split("@")[0];
      const prev = byKey.get(key);
      if (!prev || rank[status] > rank[prev.status]) byKey.set(key, { status, at: row.lastFetchAt });
    }
    out.set(row.number, byKey);
  }
  return out;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" });

export function PoolStatusBadge({ status, channel }: { status?: ChannelPoolStatus; channel?: string }) {
  if (!status) return null;
  const on = channel ? ` on ${channel}` : "";
  const title = `ErsatzTV, at the last build${on} (${when(status.at)})`;
  return (
    <span title={title}>
      {status.status === "ok" ? (
        <Badge tone="ok">has items{on}</Badge>
      ) : status.status === "empty" ? (
        <Badge tone="warn">empty{on}</Badge>
      ) : (
        <Badge tone="error">query failed{on}</Badge>
      )}
    </span>
  );
}
