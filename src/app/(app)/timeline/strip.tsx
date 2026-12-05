import { HOUR, hhmm } from "@/planner/time";
import type { Segment, SegmentKind } from "@/planner/types";

export const KIND_STYLE: Record<SegmentKind, { cls: string; label: string }> = {
  live: { cls: "bg-red-500 text-white dark:bg-red-600", label: "Live" },
  postgame: { cls: "bg-red-200 text-red-950 dark:bg-red-900 dark:text-red-100", label: "Post-game (ended early)" },
  recap: { cls: "bg-amber-300 text-amber-950 dark:bg-amber-700 dark:text-amber-50", label: "Recap" },
  show: { cls: "bg-violet-300 text-violet-950 dark:bg-violet-700 dark:text-violet-50", label: "Show" },
  daypart: { cls: "bg-sky-200 text-sky-950 dark:bg-sky-900 dark:text-sky-100", label: "Day grid" },
  filler: { cls: "bg-zinc-300 dark:bg-zinc-700", label: "Filler" },
  gap: {
    cls: "bg-[repeating-linear-gradient(45deg,var(--color-red-300)_0_4px,transparent_4px_8px)] text-red-800 dark:text-red-200",
    label: "No daypart",
  },
};

/**
 * One broadcast day (24 h from `dayStart`, wall time) of a channel. Segments
 * are clipped to the day; the part before `now` is dimmed.
 */
export function DayStrip({ segments, dayStart, now }: { segments: Segment[]; dayStart: number; now: number }) {
  const end = dayStart + 24 * HOUR;
  const pct = (t: number) => `${(((Math.min(Math.max(t, dayStart), end) - dayStart) / (24 * HOUR)) * 100).toFixed(3)}%`;
  const shown = segments.filter((s) => s.end > dayStart && s.start < end);
  const ticks = Array.from({ length: 9 }, (_, i) => dayStart + i * 3 * HOUR);
  return (
    <div>
      <div className="relative h-9 overflow-hidden rounded-md bg-zinc-100 dark:bg-zinc-900">
        {shown.map((s, i) => {
          const width = ((Math.min(s.end, end) - Math.max(s.start, dayStart)) / (24 * HOUR)) * 100;
          return (
            <div
              key={i}
              title={`${hhmm(s.start)}–${hhmm(s.end)}${s.estimated ? " (estimated)" : ""} · ${s.kind === "live" ? "LIVE · " : ""}${s.label}${s.kind === "daypart" ? ` (${s.content})` : ""}`}
              className={`absolute inset-y-0 flex items-center overflow-hidden border-r border-white/60 px-1.5 text-[11px] font-medium dark:border-zinc-950/60 ${KIND_STYLE[s.kind].cls} ${s.estimated ? "opacity-80" : ""}`}
              style={{ left: pct(s.start), width: `${width}%` }}
            >
              {width > 5 && <span className="truncate">{s.label}</span>}
            </div>
          );
        })}
        {now > dayStart && (
          <div className="absolute inset-y-0 left-0 bg-white/60 dark:bg-zinc-950/60" style={{ width: pct(now) }} />
        )}
        {now > dayStart && now < end && <div className="absolute inset-y-0 w-0.5 bg-red-600" style={{ left: pct(now) }} />}
      </div>
      <div className="relative mt-0.5 h-3.5 text-[10px] tabular-nums text-zinc-500">
        {ticks.map((t, i) => (
          <span
            key={t}
            className={`absolute ${i === 0 ? "" : i === ticks.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`}
            style={{ left: pct(t) }}
          >
            {hhmm(t)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** The kinds present, in a fixed order. */
export function Legend({ kinds }: { kinds: Set<SegmentKind> }) {
  return (
    <div className="flex flex-wrap gap-3 text-xs text-zinc-600 dark:text-zinc-400">
      {(Object.keys(KIND_STYLE) as SegmentKind[]).filter((k) => kinds.has(k)).map((k) => (
        <span key={k} className="flex items-center gap-1.5">
          <span className={`inline-block h-3 w-4 rounded-sm ${KIND_STYLE[k].cls}`} />
          {KIND_STYLE[k].label}
        </span>
      ))}
    </div>
  );
}
