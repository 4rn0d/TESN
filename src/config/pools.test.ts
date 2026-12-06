import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { contentFor, parsePoolStatus } from "@/runtime/plan-service";
import { parseConfigText } from "./io";
import { hoistSharedPools, resolvePools } from "./pool-refs";
import { ensureChannelPools, neededPools } from "./pools";
import { buildQuery, builderMatches, checkQuery, parseQuery } from "./query";
import { configSchema, type ConfigDoc } from "./schema";

const raw = () => parseConfigText(fs.readFileSync("config/sample.yaml", "utf8")) as ConfigDoc;
const parse = (input: unknown) => configSchema.parse(input) as ConfigDoc;

/** The sample as a config from before shared pools: every channel spells out its pools, no library. */
function legacy(): Record<string, unknown> {
  const doc = raw();
  const { pools: library, ...rest } = doc;
  return {
    ...rest,
    channels: doc.channels.map((c) => ({
      ...c,
      pools: resolvePools(c, library).map((p) => ({ key: p.key, kind: p.kind, query: p.query, order: p.order })),
    })),
  };
}

describe("shared pools", () => {
  it("shares identical pools from an older config, keeps differing ones per channel", () => {
    const doc = parse(legacy());
    expect(doc.pools.map((p) => p.key)).toContain("RECAP");
    expect(doc.pools.map((p) => p.key)).not.toContain("SHOWS"); // defined differently on 101 and 102
    for (const c of doc.channels) {
      expect(c.pools).toContain("RECAP");
      expect(c.pools.find((p) => typeof p !== "string" && p.key === "SHOWS")).toBeTruthy();
    }
  });

  it("declares exactly the same pools, in the same order, as before shared pools", () => {
    const before = legacy() as unknown as ConfigDoc;
    const after = parse(raw());
    const hoisted = parse(legacy());
    for (const c of after.channels) {
      // the old format, read as it was: no library, every pool the channel's own
      const old = contentFor({ ...before, pools: [] } as ConfigDoc, c.number)!.pools;
      expect(contentFor(after, c.number)!.pools).toEqual(old);
      expect(contentFor(hoisted, c.number)!.pools).toEqual(old);
    }
  });

  it("refuses a channel listing a shared pool that doesn't exist", () => {
    const doc = raw();
    doc.channels[0].pools.push("NOPE");
    const result = configSchema.safeParse(doc);
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/shared pool NOPE doesn't exist/);
  });

  it("adds a shared pool to a channel when its day grid picks it, at the end of its list", () => {
    const doc = parse(raw());
    const main = doc.channels.find((c) => c.role === "main_event")!;
    expect(main.pools).not.toContain("PLATCHAT");
    main.dayparts[0].pool = "PLATCHAT";
    const before = [...main.pools];
    expect(ensureChannelPools(doc)).toEqual([`PLATCHAT → ${main.number}`]);
    expect(main.pools).toEqual([...before, "PLATCHAT"]);
    expect(configSchema.safeParse(doc).success).toBe(true);
  });

  it("needs nothing the sample's channels don't already list", () => {
    const doc = parse(raw());
    for (const c of doc.channels) {
      const listed = new Set(c.pools.map((p) => (typeof p === "string" ? p : p.key)));
      expect(neededPools(doc, c).filter((k) => !listed.has(k))).toEqual([]);
    }
  });

  it("leaves a config that already has shared pools alone", () => {
    const doc = raw();
    expect(parse(doc).pools).toEqual(doc.pools);
    expect(parse(doc).channels.map((c) => c.pools)).toEqual(doc.channels.map((c) => c.pools));
    // hoisting only ever looks at full pools: a list of keys has nothing to share
    expect(hoistSharedPools({ channels: doc.channels }).pools).toEqual([]);
  });
});

describe("query builder", () => {
  it("reads and writes the usual shapes unchanged", () => {
    for (const q of [
      'library_name:"VCT Highlights" AND released_inthelast:"2 days"',
      '(library_name:"Studio - Plat Chat" OR library_name:"Studio - Airen") AND released_inthelast:"7 days"',
      'library_name:"VCT Classics" OR library_name:"VCT Highlights"',
      'library_name:"VCT Classics" AND title:"FULL MATCH"',
      'library_name:"VCT Highlights" AND ({teams})',
      "library_id:18",
    ])
      expect(builderMatches(q)).toBe(true);
  });

  it("keeps what it can't show as extra conditions", () => {
    const q = 'library_name:"VCT Matches" OR (library_name:"VCT Classics" AND title:"FULL MATCH")';
    expect(parseQuery(q)).toEqual({ libraries: [], title: "", released: null, extra: q });
    expect(buildQuery(parseQuery(q))).toBe(q);
  });

  it("builds a query from its fields", () => {
    expect(buildQuery({ libraries: ["A", "B"], title: "FULL", released: { n: 3, unit: "weeks" }, extra: "type:episode" })).toBe(
      '(library_name:"A" OR library_name:"B") AND title:"FULL" AND released_inthelast:"3 weeks" AND type:episode',
    );
    expect(buildQuery({ libraries: ["A"], title: "", released: null, extra: "x OR y" })).toBe('library_name:"A" AND (x OR y)');
  });

  it("flags likely mistakes, and nothing in the sample's queries", () => {
    expect(checkQuery('library_name:"VCT')).toContain("A double quote isn't closed.");
    expect(checkQuery('(library_name:"A"')).toContain("A parenthesis isn't closed.");
    expect(checkQuery('library_name:"A" and title:"B"').join()).toMatch(/upper case/);
    expect(checkQuery('libary_name:"A"').join()).toMatch(/did you mean library_name/);
    expect(checkQuery("released_inthelast:7").join()).toMatch(/quoted length/);
    const doc = parse(raw());
    const queries = [...doc.pools, ...doc.channels.flatMap((c) => c.pools.filter((p) => typeof p !== "string"))].map((p) =>
      typeof p === "string" ? "" : p.query,
    );
    for (const q of queries) expect([q, checkQuery(q)]).toEqual([q, []]);
  });
});

describe("renderer pool status", () => {
  it("reads KEY:status pairs and drops anything else", () => {
    expect(parsePoolStatus(null)).toBeNull();
    expect(parsePoolStatus("RECAP:ok,SHOWS:empty,TEAM_HIGHLIGHTS@2026-12-07:failed,bad key:ok,X:weird")).toEqual({
      RECAP: "ok",
      SHOWS: "empty",
      "TEAM_HIGHLIGHTS@2026-12-07": "failed",
    });
  });
});
