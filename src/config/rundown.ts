import { SHOW_MODES, type ShowSegmentConfig } from "./schema";

// A show's rundown as the editor shows it: one segment per line,
//   POOL fill                 until the show's end
//   POOL count 2              2 items
//   POOL minutes 30           30 minutes of whole items
// and an optional "or FALLBACK" pool for when POOL has nothing.

export const RUNDOWN_HELP = "One segment per line: POOL fill · POOL count 2 · POOL minutes 30, optionally followed by: or FALLBACK_POOL";

export function formatRundown(rundown: ShowSegmentConfig[]): string {
  return rundown
    .map((s) => [s.pool, s.mode, s.mode === "fill" ? null : String(s.n), s.fallback ? `or ${s.fallback}` : null].filter(Boolean).join(" "))
    .join("\n");
}

/** The segments, or an error message naming the line. */
export function parseRundown(text: string): ShowSegmentConfig[] | string {
  const out: ShowSegmentConfig[] = [];
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  for (const [i, line] of lines.entries()) {
    const m = /^([A-Za-z][A-Za-z0-9_]*)\s+(\w+)(?:\s+(\d+))?(?:\s+or\s+([A-Za-z][A-Za-z0-9_]*))?$/i.exec(line);
    const mode = m?.[2].toLowerCase() as ShowSegmentConfig["mode"] | undefined;
    if (!m || !mode || !SHOW_MODES.includes(mode))
      return `Rundown line ${i + 1} ("${line}"): write POOL fill, POOL count 2 or POOL minutes 30 (then optionally: or FALLBACK)`;
    if (mode !== "fill" && !m[3]) return `Rundown line ${i + 1} ("${line}"): ${mode} needs a number`;
    out.push({ pool: m[1].toUpperCase(), mode, n: mode === "fill" ? 1 : Number(m[3]), fallback: m[4] ? m[4].toUpperCase() : null });
  }
  if (!out.length) return "A show needs at least one rundown line";
  return out;
}
