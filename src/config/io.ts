import { parse, stringify } from "yaml";
import type { ConfigDoc } from "./schema";

const HEADER = `# TESN Control config export
# Import it from Config → Import, or: npm run config:import -- <file>
`;

export function toYaml(doc: ConfigDoc): string {
  return HEADER + stringify(doc, { lineWidth: 0 });
}

export function toJson(doc: ConfigDoc): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

/** Parses YAML (JSON is valid YAML too). Throws with a readable message. */
export function parseConfigText(text: string): unknown {
  try {
    return parse(text);
  } catch (err) {
    throw new Error(`Not valid YAML/JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
}
