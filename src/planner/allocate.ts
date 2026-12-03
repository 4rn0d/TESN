import type { Block, Placement } from "./types";

const byRank = (a: Block, b: Block) => {
  for (let i = 0; i < 3; i++) if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
  return 0;
};

/**
 * Main Event timeline (port of tesn_main_event.allocate): at each moment, the
 * best-ranked live block the VCT channel isn't showing; if there is none, the
 * VCT channel's block. A block that resumes after being displaced is titled
 * "(continued)" (plan §5 rule 2).
 */
export function allocate(blocks: Block[], vctKeys: Set<string>): Placement[] {
  const points = [...new Set(blocks.flatMap((b) => [b.start, b.end]))].sort((a, b) => a - b);
  const out: Omit<Placement, "title">[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const [s, e] = [points[i], points[i + 1]];
    const active = blocks.filter((b) => b.start <= s && s < b.end).sort(byRank);
    if (active.length === 0) continue;
    const onVct = active.find((b) => vctKeys.has(b.key));
    const others = active.filter((b) => b !== onVct);
    const pick = others[0] ?? onVct!;
    const last = out[out.length - 1];
    if (last && last.block === pick && last.end === s) last.end = e;
    else out.push({ start: s, end: e, block: pick });
  }
  return out.map((p) => ({ ...p, title: p.block.title + (p.start > p.block.start ? " (continued)" : "") }));
}
