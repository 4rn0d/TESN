"use client";

import { useId, useMemo, useState } from "react";
import { buildQuery, builderMatches, checkQuery, parseQuery, RELEASED_UNITS, type QueryParts, type ReleasedUnit } from "@/config/query";
import type { PoolConfig } from "@/config/schema";
import { Hidden, Submit } from "@/app/ui";

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700";
const labelCls = "flex flex-col gap-1 text-sm";
const labelText = "text-zinc-600 dark:text-zinc-400";
const chipCls =
  "inline-flex items-center gap-1 rounded-full bg-zinc-200 py-0.5 pl-2.5 pr-1 text-xs font-medium text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200";

/**
 * A pool: key, what it's for, and what it plays. Search queries are edited
 * with a builder (libraries, title, released in the last…, anything else),
 * with the query itself always visible and editable, and checked as you type.
 */
export function PoolForm({
  action,
  pool,
  hidden,
  libraries,
  submitLabel,
}: {
  action: (f: FormData) => Promise<void>;
  pool?: PoolConfig;
  /** Extra fields for the action (channel, original key). */
  hidden: Record<string, string>;
  /** Library names to suggest (from the existing queries). */
  libraries: string[];
  submitLabel: string;
}) {
  const id = useId();
  const [kind, setKind] = useState<PoolConfig["kind"]>(pool?.kind ?? "search");
  const [query, setQuery] = useState(pool?.query ?? "");
  // the builder takes over only when it shows the query exactly as written
  const [mode, setMode] = useState<"builder" | "text">(!pool || builderMatches(pool.query) ? "builder" : "text");
  const parts = useMemo(() => parseQuery(query), [query]);
  const problems = kind === "search" && query.trim() ? checkQuery(query) : [];
  const set = (p: Partial<QueryParts>) => setQuery(buildQuery({ ...parts, ...p }));

  return (
    <form action={action} className="flex flex-col gap-4">
      {Object.entries(hidden).map(([k, v]) => (
        <Hidden key={k} name={k} value={v} />
      ))}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <label className={labelCls}>
          <span className={labelText}>Key</span>
          <input name="key" required defaultValue={pool?.key} placeholder="SHOWS" className={`${inputCls} font-mono uppercase`} />
        </label>
        <label className={`${labelCls} sm:col-span-3`}>
          <span className={labelText}>What it&apos;s for</span>
          <input name="note" defaultValue={pool?.note} placeholder="Studio shows for the afternoon" className={inputCls} />
        </label>
        <label className={labelCls}>
          <span className={labelText}>Source</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as PoolConfig["kind"])} className={inputCls}>
            <option value="search">ErsatzTV search</option>
            <option value="collection">ErsatzTV collection</option>
          </select>
        </label>
        <label className={labelCls}>
          <span className={labelText}>Order</span>
          <select name="order" defaultValue={pool?.order ?? "shuffle"} className={inputCls}>
            <option value="shuffle">Shuffle</option>
            <option value="chronological">Oldest first</option>
          </select>
        </label>
      </div>

      {kind === "collection" ? (
        <label className={labelCls}>
          <span className={labelText}>Collection name</span>
          <input name="query" required value={query} onChange={(e) => setQuery(e.target.value)} className={inputCls} placeholder="VCT Classics" />
          <span className="text-xs text-zinc-500">Exactly as the collection is named in ErsatzTV.</span>
        </label>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">What it plays</span>
            <div className="flex rounded-md border border-zinc-300 text-xs dark:border-zinc-700">
              {(["builder", "text"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`px-2.5 py-1 first:rounded-l-md last:rounded-r-md ${
                    mode === m ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900" : "text-zinc-600 dark:text-zinc-400"
                  }`}
                >
                  {m === "builder" ? "Builder" : "Query"}
                </button>
              ))}
            </div>
          </div>

          {mode === "builder" && (
            <>
              <Libraries
                listId={`${id}-libraries`}
                value={parts.libraries}
                suggestions={libraries}
                onChange={(libs) => set({ libraries: libs })}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className={labelCls}>
                  <span className={labelText}>Title contains</span>
                  <input value={parts.title} onChange={(e) => set({ title: e.target.value })} placeholder="FULL MATCH" className={inputCls} />
                </label>
                <div className={labelCls}>
                  <span className={labelText}>Released in the last</span>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={1}
                      value={parts.released?.n ?? ""}
                      placeholder="any time"
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        set({ released: n > 0 ? { n, unit: parts.released?.unit ?? "days" } : null });
                      }}
                      className={`${inputCls} w-28`}
                      aria-label="Released in the last (number)"
                    />
                    <select
                      value={parts.released?.unit ?? "days"}
                      disabled={!parts.released}
                      onChange={(e) => parts.released && set({ released: { ...parts.released, unit: e.target.value as ReleasedUnit } })}
                      className={`${inputCls} w-32 disabled:opacity-50`}
                      aria-label="Released in the last (unit)"
                    >
                      {RELEASED_UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
              <label className={labelCls}>
                <span className={labelText}>Also matching (optional, ErsatzTV search syntax)</span>
                <input
                  value={parts.extra}
                  onChange={(e) => set({ extra: e.target.value })}
                  placeholder='type:episode   or   NOT title:"Teaser"'
                  className={`${inputCls} font-mono`}
                />
              </label>
            </>
          )}

          <label className={labelCls}>
            <span className={labelText}>{mode === "builder" ? "Resulting query" : "Query"}</span>
            <textarea
              name="query"
              required
              rows={mode === "builder" ? 2 : 3}
              value={query}
              readOnly={mode === "builder"}
              onChange={(e) => setQuery(e.target.value)}
              className={`${inputCls} font-mono text-xs ${mode === "builder" ? "bg-zinc-50 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400" : ""}`}
            />
            <span className="text-xs text-zinc-500">
              {mode === "builder"
                ? "Switch to Query to edit it by hand (OR between groups, library_id, other fields)."
                : builderMatches(query) || !query.trim()
                  ? "The builder can show this query."
                  : "The builder would rewrite this query; keep editing it here."}{" "}
              <code className="font-mono">{"{teams}"}</code> stands for the day&apos;s teams (pools used in shows only).
            </span>
          </label>
          {problems.length > 0 && (
            <ul className="list-disc rounded-md border border-amber-300 bg-amber-50 py-2 pl-8 pr-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div>
        <Submit tone={pool ? "quiet" : "primary"}>{submitLabel}</Submit>
      </div>
    </form>
  );
}

function Libraries({
  listId,
  value,
  suggestions,
  onChange,
}: {
  listId: string;
  value: string[];
  suggestions: string[];
  onChange: (libs: string[]) => void;
}) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const name = draft.trim().replace(/"/g, "");
    if (name && !value.includes(name)) onChange([...value, name]);
    setDraft("");
  };
  return (
    <div className={labelCls}>
      <span className={labelText}>From the libraries</span>
      {value.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {value.map((l) => (
            <span key={l} className={chipCls}>
              {l}
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x !== l))}
                className="rounded-full px-1 text-zinc-500 hover:bg-zinc-300 hover:text-zinc-900 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
                aria-label={`Remove ${l}`}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-2">
        <input
          list={listId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder={value.length ? "Add another library" : "Library name, as in ErsatzTV"}
          className={inputCls}
        />
        <button
          type="button"
          onClick={add}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900"
        >
          Add
        </button>
      </div>
      <datalist id={listId}>
        {suggestions
          .filter((s) => !value.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
      <span className="text-xs text-zinc-500">Any of them. Leave empty to search every library.</span>
    </div>
  );
}
