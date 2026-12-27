"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth/dal";
import { loadConfig } from "@/config/store";
import { refreshEvents } from "@/events/discover";
import { resolveEvents } from "@/events/resolve";
import { refreshMatches } from "./matches";

const REFRESH_PAGES = ["/", "/timeline", "/events"];

/**
 * The one "Refresh" button (Overview, Timeline, Events): events from vlrggapi
 * first, since which ones are live decides whose matches to list, then those
 * matches (stream details in the background, as above).
 */
export async function refreshNow(f: FormData) {
  await requireUser();
  const back = String(f.get("back") ?? "");
  const page = REFRESH_PAGES.includes(back) ? back : "/";
  const url = loadConfig().settings.vlrApiUrl;
  const ev = await refreshEvents(url);
  const { events } = await resolveEvents();
  const live = events.filter((e) => e.live);
  const s = await refreshMatches(url, live.map((e) => e.vlrEventId), { background: true });
  const errors = [!ev.ok && `vlrggapi events: ${ev.error}`, s.error && !s.running && `vlrggapi matches: ${s.error}`].filter(Boolean);
  const q = errors.length
    ? `error=${encodeURIComponent(errors.join("\n"))}`
    : `saved=${encodeURIComponent(
        `Refreshed: ${ev.ok ? ev.count : 0} event(s), ${live.length} live.${
          s.total ? ` Fetching ${s.total} stream list(s) in the background (about ${Math.ceil((s.total * 3.2) / 60)} min).` : ""
        }`,
      )}`;
  redirect(`${page}?${q}`);
}
