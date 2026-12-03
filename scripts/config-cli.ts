/**
 * Config import/export from the command line (same code as the UI).
 *
 *   npm run config:import -- <file.yaml|file.json>
 *   npm run config:export -- [--json] [out-file]       (stdout when no file)
 *   npm run config:events -- [--offline] [out-file]    classified vlr events, JSON
 *
 * Uses TESN_DB_PATH like the app; runs pending migrations first.
 */
import fs from "node:fs";
import { getDb } from "@/db";
import { runMigrations } from "@/db/migrate";
import { parseConfigText, toJson, toYaml } from "@/config/io";
import { loadConfig, saveConfig } from "@/config/store";
import { classify } from "@/events/classify";
import { cachedEvents, refreshEvents } from "@/events/discover";

const [cmd, ...rest] = process.argv.slice(2);
const log = (msg: string) => process.stderr.write(msg + "\n");
const fileArg = () => rest.find((a) => !a.startsWith("--"));

function write(text: string, file?: string) {
  if (file) {
    fs.writeFileSync(file, text);
    log(`Wrote ${file}`);
  } else process.stdout.write(text);
}

async function main(): Promise<number> {
  const quietLog = console.log;
  console.log = (...a: unknown[]) => log(a.join(" ")); // keep stdout clean for output
  runMigrations();
  console.log = quietLog;

  if (cmd === "import") {
    const file = rest[0];
    if (!file) return usage();
    const result = saveConfig(parseConfigText(fs.readFileSync(file, "utf8")));
    if (!result.ok) {
      log(`Import refused, nothing changed:\n- ${result.errors.join("\n- ")}`);
      return 1;
    }
    const d = result.doc;
    log(
      `Imported ${file}: ${d.regions.length} region(s), ` +
        `${d.regions.reduce((n, r) => n + r.broadcasts.length, 0)} broadcast(s), ` +
        `${d.eventOverrides.length} event override(s), ${d.channels.length} channel(s), ` +
        `${d.graphics.length} graphics preset(s)`,
    );
    return 0;
  }

  if (cmd === "export") {
    const doc = loadConfig();
    write(rest.includes("--json") ? toJson(doc) : toYaml(doc), fileArg());
    return 0;
  }

  if (cmd === "events") {
    const doc = loadConfig();
    if (!rest.includes("--offline")) {
      const r = await refreshEvents(doc.settings.vlrApiUrl);
      if (!r.ok) {
        log(`vlrggapi unreachable (${r.error}); using the cached list`);
      } else log(`vlrggapi lists ${r.count} event(s)`);
    }
    const events = classify(cachedEvents(), doc);
    log(`${events.filter((e) => e.live).length} live`);
    write(JSON.stringify(events, null, 2) + "\n", fileArg());
    return 0;
  }

  return usage();
}

function usage() {
  log("usage: config-cli import <file> | export [--json] [out-file] | events [--offline] [out-file]");
  return 2;
}

// Set the code and let Node exit on its own: process.exit() while fetch's
// keep-alive sockets are closing trips a libuv assertion on Windows.
main().then((code) => {
  process.exitCode = code;
  getDb().$client.close();
});
