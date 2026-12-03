import { loadConfig } from "@/config/store";
import { classify, type ResolvedEvent } from "./classify";
import { cachedEvents, lastRefresh, refreshIfStale, type RefreshResult } from "./discover";

export type EventsView = {
  events: ResolvedEvent[];
  refresh: RefreshResult | null;
};

/** Current events as TESN sees them: refreshed from vlrggapi when stale, then classified. */
export async function resolveEvents(): Promise<EventsView> {
  const doc = loadConfig();
  await refreshIfStale(doc.settings.vlrApiUrl);
  return { events: classify(cachedEvents(), doc), refresh: lastRefresh() };
}
