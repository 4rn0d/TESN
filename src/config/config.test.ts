import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { parseConfigText, toYaml } from "./io";
import type { ConfigDoc } from "./schema";

// Each test gets its own SQLite file; set before the db module is loaded.
let dir: string;
beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "tesn-test-"));
  process.env.TESN_DB_PATH = path.join(dir, "tesn.db");
  process.env.TESN_MIGRATIONS_DIR = path.resolve("drizzle");
  (globalThis as { tesnDb?: unknown }).tesnDb = undefined;
  const { runMigrations } = await import("@/db/migrate");
  runMigrations();
});

const sample = (): ConfigDoc =>
  parseConfigText(fs.readFileSync("config/sample.yaml", "utf8")) as ConfigDoc;

describe("config store", () => {
  it("exports exactly what was imported (round trip)", async () => {
    const { saveConfig, loadConfig } = await import("./store");
    const result = saveConfig(sample());
    expect(result).toMatchObject({ ok: true });
    expect(loadConfig()).toEqual(sample());
  });

  it("survives a YAML export and re-import unchanged", async () => {
    const { saveConfig, loadConfig } = await import("./store");
    saveConfig(sample());
    const yaml = toYaml(loadConfig());
    saveConfig(parseConfigText(yaml));
    expect(loadConfig()).toEqual(sample());
  });

  it("refuses a config whose daypart points at a missing pool, and changes nothing", async () => {
    const { saveConfig, loadConfig } = await import("./store");
    saveConfig(sample());
    const bad = sample();
    bad.channels[0].dayparts[0].pool = "NOPE";
    const result = saveConfig(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join()).toMatch(/unknown pool NOPE/);
    expect(loadConfig()).toEqual(sample());
  });

  it("refuses https Dispatcharr URLs and duplicate live keys", async () => {
    const { saveConfig } = await import("./store");
    const bad = sample();
    bad.settings.dispatcharrUrl = "https://dispatcharr.local";
    const americas = bad.regions.find((r) => r.key === "americas")!;
    americas.broadcasts.push({ ...americas.broadcasts[0] });
    const result = saveConfig(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join()).toMatch(/plain http/);
      expect(result.errors.join()).toMatch(/used by two feeds/);
    }
  });

  it("starts from defaults on an empty database", async () => {
    const { loadConfig } = await import("./store");
    const doc = loadConfig();
    expect(doc.eventOverrides).toEqual([]);
    expect(doc.regions.map((r) => r.key)).toEqual(["international", "americas", "emea", "pacific", "china"]);
    expect(doc.classification.minLiveTier).toBe(4);
    expect(doc.timing.boMinutes).toEqual({ "1": 60, "3": 150, "5": 210 });
  });

  it("refuses carrying a broadcast without a relay search, or a pool named like a live feed", async () => {
    const { saveConfig } = await import("./store");
    const bad = sample();
    const main = bad.channels.find((c) => c.role === "main_event")!;
    main.liveKeys.push("LIVE_EMEA"); // EMEA has no relay search in the sample
    main.pools.push({ key: "LIVE_AMERICAS", kind: "search", query: "x", order: "shuffle" });
    const result = saveConfig(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join()).toMatch(/carries LIVE_EMEA, which has no relay search yet/);
      expect(result.errors.join()).toMatch(/pool LIVE_AMERICAS has the name of a live feed/);
    }
  });

  it("fills standard rules and regions in a minimal file, and refuses version 1 files", async () => {
    const { saveConfig, loadConfig } = await import("./store");
    const minimal = sample() as Partial<ConfigDoc> & Pick<ConfigDoc, "regions">;
    delete minimal.classification;
    minimal.regions = minimal.regions.map((r) => ({ key: r.key, broadcasts: r.broadcasts })) as ConfigDoc["regions"];
    expect(saveConfig(minimal)).toMatchObject({ ok: true });
    expect(loadConfig()).toEqual(sample());
    const old = saveConfig({ ...sample(), version: 1 });
    expect(old.ok).toBe(false);
    if (!old.ok) expect(old.errors.join()).toMatch(/older TESN Control/);
  });
});
