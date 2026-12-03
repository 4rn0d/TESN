"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth/dal";
import { loadConfig } from "@/config/store";
import { resolveEvents } from "@/events/resolve";
import { refreshMatches } from "./matches";

/** "Refresh matches": lists now, stream details in the background (3.2 s apart). */
export async function refreshMatchesNow() {
  await requireUser();
  const { events } = await resolveEvents();
  const ids = events.filter((e) => e.live).map((e) => e.vlrEventId);
  const s = await refreshMatches(loadConfig().settings.vlrApiUrl, ids, { background: true });
  const q = s.error && !s.running ? `error=${encodeURIComponent(`vlrggapi: ${s.error}`)}` : `saved=${encodeURIComponent(
    s.total ? `Match lists refreshed; fetching ${s.total} stream list(s) in the background (about ${Math.ceil((s.total * 3.2) / 60)} min).` : "Match lists refreshed; stream lists are up to date.",
  )}`;
  redirect(`/timeline?${q}`);
}
