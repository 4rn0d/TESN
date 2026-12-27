import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { Match } from "./types";

// Each test gets its own SQLite file; set before the db module is loaded.
beforeEach(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tesn-test-"));
  process.env.TESN_DB_PATH = path.join(dir, "tesn.db");
  process.env.TESN_MIGRATIONS_DIR = path.resolve("drizzle");
  (globalThis as { tesnDb?: unknown }).tesnDb = undefined;
  const { runMigrations } = await import("@/db/migrate");
  runMigrations();
});

const match = (over: Partial<Match> = {}): Match => ({
  id: "793742",
  eventId: 3179,
  timestamp: "2026-12-06 22:00:00",
  series: "Grand Final",
  team1: "YFP",
  team2: "Shopify Rebellion Black",
  status: "Upcoming",
  ...over,
});

describe("match start times", () => {
  it("reads vlr's listed date and time as US Eastern", async () => {
    const { listedTimestamp } = await import("./matches");
    // pairs vlrggapi returned with both (December: UTC-5)
    expect(listedTimestamp("Mon, December 7, 2026", "3:00 AM")).toBe("2026-12-07 08:00:00");
    expect(listedTimestamp("Tue, December 8, 2026", "1:00 AM")).toBe("2026-12-08 06:00:00");
    expect(listedTimestamp("Sun, December 6, 2026", "5:00 PM")).toBe("2026-12-06 22:00:00");
    expect(listedTimestamp("Sat, July 4, 2026", "12:30 PM")).toBe("2026-07-04 16:30:00"); // summer: UTC-4
    expect(listedTimestamp("Sat, July 4, 2026", "12:15 AM")).toBe("2026-07-04 04:15:00");
    expect(listedTimestamp("TBD", "")).toBeNull();
  });

  it("keeps a match's start when vlrggapi drops it as the match goes live", async () => {
    const { saveMatches, cachedMatches } = await import("./matches");
    saveMatches([match()]);
    saveMatches([{ ...match({ timestamp: null, status: "LIVE" }), listed: null }]);
    expect(cachedMatches([3179]).matches[0]).toMatchObject({ status: "LIVE", timestamp: "2026-12-06 22:00:00" });
  });

  it("uses the listed start for a match first seen live, and vlrggapi's own time over it", async () => {
    const { saveMatches, cachedMatches } = await import("./matches");
    saveMatches([{ ...match({ timestamp: null, status: "LIVE" }), listed: "2026-12-06 22:00:00" }]);
    expect(cachedMatches([3179]).matches[0].timestamp).toBe("2026-12-06 22:00:00");
    saveMatches([{ ...match({ timestamp: "2026-12-06 22:30:00" }), listed: "2026-12-06 22:00:00" }]);
    expect(cachedMatches([3179]).matches[0].timestamp).toBe("2026-12-06 22:30:00");
  });

  // vlrggapi on 2026-12-27, VCT 2027: Americas Kickoff, Lower Round 1: listed for
  // Jan 28 at 3:00 PM (20:00 UTC) with a unix_timestamp of today 21:45
  const kickoff = { timestamp: "2026-12-27 21:45:00", listed: "2027-01-28 20:00:00" };

  it("trusts the listed date and time over a vlrggapi start more than 12 h off", async () => {
    const { matchStart, listedTimestamp } = await import("./matches");
    expect(listedTimestamp("Thu, January 28, 2027", "3:00 PM")).toBe(kickoff.listed);
    expect(matchStart(kickoff.timestamp, kickoff.listed)).toBe(kickoff.listed);
    // close to the listing: vlrggapi's own start, as before
    expect(matchStart("2026-12-06 22:30:00", "2026-12-06 22:00:00")).toBe("2026-12-06 22:30:00");
    expect(matchStart(null, kickoff.listed)).toBe(kickoff.listed);
    expect(matchStart(kickoff.timestamp, null)).toBe(kickoff.timestamp);
  });

  it("corrects a wrong start already cached, even once vlrggapi stops sending one", async () => {
    const { saveMatches, cachedMatches } = await import("./matches");
    // cached by an older version, which trusted vlrggapi's start
    saveMatches([{ ...match({ timestamp: kickoff.timestamp }), listed: null }]);
    expect(cachedMatches([3179]).matches[0].timestamp).toBe(kickoff.timestamp);
    // next refresh: no unix_timestamp (live or over), but the listing is there
    saveMatches([{ ...match({ timestamp: null, status: "LIVE" }), listed: kickoff.listed }]);
    expect(cachedMatches([3179]).matches[0].timestamp).toBe(kickoff.listed);
  });
});
