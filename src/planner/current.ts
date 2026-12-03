import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { cachedMatches, lastListRefresh, refreshMatchesIfStale, refreshStatus } from "./matches";
import { planNetwork } from "./plan";

/**
 * The plan as of now, from cached data. Starts a background refresh of the
 * live events' matches when the lists are older than 10 minutes (details
 * follow 3.2 s apart, so a fresh install fills over a few minutes).
 */
export async function currentPlan(days = 3) {
  const doc = loadConfig();
  const { events, refresh } = await resolveEvents();
  const liveIds = events.filter((e) => e.live).map((e) => e.vlrEventId);
  refreshMatchesIfStale(doc.settings.vlrApiUrl, liveIds);
  const { matches, details } = cachedMatches(liveIds);
  const plan = planNetwork({ doc, events, matches, details, now: Date.now(), days });
  return {
    doc,
    plan,
    events,
    eventsRefresh: refresh,
    matches: { listedAt: lastListRefresh(), status: refreshStatus(), count: matches.length, withDetails: details.size },
  };
}
