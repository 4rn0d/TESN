/**
 * Planner from the command line.
 *
 *   npm run planner -- capture <fixture.json> [eventId…]
 *       Record what the planner reads from vlrggapi (event list, matches, stream
 *       lists; never scores) into a fixture. Default events: the ones going live
 *       with the config in TESN_DB_PATH. Details are fetched 3.2 s apart.
 *   npm run planner -- shadow <fixture.json> <out.json> [--all]
 *       Plan offline from a fixture, at its capture time, with the config in
 *       TESN_DB_PATH. Only the events with an override (= the scripts' events
 *       after config:from-scripts) unless --all. Output: steps per channel.
 *   npm run planner -- render <fixture.json> <out.json> [--all]
 *       Same plan, as the renderer API serves it (content + steps per channel),
 *       with the simulated steps it must reproduce (tools/test_render.py).
 */
import fs from "node:fs";
import { getDb } from "@/db";
import { runMigrations } from "@/db/migrate";
import { loadConfig } from "@/config/store";
import { classify, type VlrEvent } from "@/events/classify";
import { cachedEvents, refreshEvents } from "@/events/discover";
import { fetchDetails, fetchEventMatches, matchStart } from "@/planner/matches";
import { planNetwork, stepsJson } from "@/planner/plan";
import { contentFor, rendererSteps } from "@/runtime/plan-service";
import { DAY, parseVlrTimestamp } from "@/planner/time";
import type { Match, MatchDetails } from "@/planner/types";

export type Fixture = {
  capturedAt: string;
  events: VlrEvent[];
  matches: Match[];
  details: Record<string, MatchDetails>;
};

const [cmd, ...rest] = process.argv.slice(2);
const log = (msg: string) => process.stderr.write(msg + "\n");
const args = rest.filter((a) => !a.startsWith("--"));

async function capture(out: string, ids: number[]) {
  const doc = loadConfig();
  const api = doc.settings.vlrApiUrl;
  const refreshed = await refreshEvents(api);
  if (!refreshed.ok) throw new Error(`vlrggapi: ${refreshed.error}`);
  const events = cachedEvents();
  const eventIds = ids.length ? ids : classify(events, doc).filter((e) => e.live).map((e) => e.vlrEventId);
  const capturedAt = new Date().toISOString();
  const now = Date.parse(capturedAt);
  const matches: Match[] = [];
  // live or finished matches have no unix_timestamp: their listed start instead
  for (const id of eventIds)
    matches.push(...(await fetchEventMatches(api, id)).map(({ listed, ...m }) => ({ ...m, timestamp: matchStart(m.timestamp, listed) })));
  const inWindow = matches.filter((m) => {
    const t = m.timestamp ? parseVlrTimestamp(m.timestamp) : null;
    return t !== null && t >= now - 2 * DAY && t <= now + 5 * DAY;
  });
  log(`${eventIds.length} event(s), ${matches.length} match(es), ${inWindow.length} in the window: fetching details…`);
  const details: Record<string, MatchDetails> = {};
  for (const [i, m] of inWindow.entries()) {
    try {
      details[m.id] = await fetchDetails(api, m.id);
    } catch (e) {
      log(`  ${m.id}: ${(e as Error).message} (left unknown)`);
    }
    if ((i + 1) % 10 === 0) log(`  ${i + 1}/${inWindow.length}`);
  }
  const fixture: Fixture = { capturedAt, events, matches, details };
  fs.writeFileSync(out, JSON.stringify(fixture, null, 1) + "\n");
  log(`Wrote ${out}`);
}

function fixturePlan(fixturePath: string, all: boolean) {
  const fx = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Fixture;
  const doc = loadConfig();
  const ids = new Set(doc.eventOverrides.map((o) => o.vlrEventId));
  const events = classify(fx.events, doc).filter((e) => all || ids.has(e.vlrEventId));
  const plan = planNetwork({ doc, events, matches: fx.matches, details: new Map(Object.entries(fx.details)), now: Date.parse(fx.capturedAt), days: 3 });
  return { fx, doc, plan };
}

function render(fixturePath: string, out: string, all: boolean) {
  const { fx, doc, plan } = fixturePlan(fixturePath, all);
  const channels = Object.fromEntries(
    plan.channels.map((c) => {
      const content = contentFor(doc, c.channel.number, plan.days)!;
      const { steps, warnings } = rendererSteps(c, plan.tz, new Set(content.pools.map((p) => p.key)));
      return [c.channel.number, { content, plan: { version: "fixture", steps, warnings }, expected: stepsJson(c.steps, plan.tz) }];
    }),
  );
  fs.writeFileSync(out, JSON.stringify({ capturedAt: fx.capturedAt, tz: plan.tz, channels }, null, 1) + "\n");
  log(`Wrote ${out}: ` + plan.channels.map((c) => `${c.channel.number}: ${c.steps.length} steps`).join(", "));
}

function shadow(fixturePath: string, out: string, all: boolean) {
  const fx = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Fixture;
  const doc = loadConfig();
  const ids = new Set(doc.eventOverrides.map((o) => o.vlrEventId));
  const events = classify(fx.events, doc).filter((e) => all || ids.has(e.vlrEventId));
  const plan = planNetwork({
    doc,
    events,
    matches: fx.matches,
    details: new Map(Object.entries(fx.details)),
    now: Date.parse(fx.capturedAt),
    days: 3,
  });
  const channels = Object.fromEntries(plan.channels.map((c) => [c.channel.number, stepsJson(c.steps, plan.tz)]));
  fs.writeFileSync(out, JSON.stringify({ capturedAt: fx.capturedAt, tz: plan.tz, channels }, null, 1) + "\n");
  log(
    `Wrote ${out}: ${plan.blocks.length} block(s); ` +
      plan.channels.map((c) => `${c.channel.number}: ${c.steps.length} steps`).join(", "),
  );
}

async function main(): Promise<number> {
  const quiet = console.log;
  console.log = (...a: unknown[]) => log(a.join(" "));
  runMigrations();
  console.log = quiet;
  if (cmd === "capture" && args[0]) {
    await capture(args[0], args.slice(1).map(Number));
    return 0;
  }
  if (cmd === "shadow" && args[0] && args[1]) {
    shadow(args[0], args[1], rest.includes("--all"));
    return 0;
  }
  if (cmd === "render" && args[0] && args[1]) {
    render(args[0], args[1], rest.includes("--all"));
    return 0;
  }
  log("usage: planner-cli.ts capture <fixture.json> [eventId…] | shadow|render <fixture.json> <out.json> [--all]");
  return 2;
}

// Set the code and let Node exit on its own (process.exit() trips a libuv
// assertion on Windows while fetch sockets close), as config-cli does.
main()
  .then(
    (code) => (process.exitCode = code),
    (e) => {
      log(e instanceof Error ? e.message : String(e));
      process.exitCode = 1;
    },
  )
  .finally(() => getDb().$client.close());
