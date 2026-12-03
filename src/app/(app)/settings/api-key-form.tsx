"use client";

import { useState, useTransition } from "react";
import { removeErsatztvApiKey, saveErsatztvApiKey, testErsatztvKey } from "@/runtime/actions";
import { Code, Notice, Submit } from "../../ui";

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-transparent px-2.5 py-1.5 font-mono text-sm outline-none focus:border-zinc-500 dark:border-zinc-700";
const quietBtn =
  "rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900";
const primaryBtn =
  "rounded-md bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

type Result = { ok: boolean; message: string; key: string };

/**
 * Test runs in place (the typed key stays in the field); Save unlocks only once
 * ErsatzTV has accepted exactly the key in the field, and locks again on edit.
 */
export function ApiKeyForm({ source, envName }: { source: "env" | "settings" | null; envName: string }) {
  const [key, setKey] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [testing, startTest] = useTransition();
  const typed = key.trim();
  const tested = result?.ok && result.key === typed && typed !== "";

  const test = () =>
    startTest(async () => {
      const r = await testErsatztvKey(typed);
      setResult({ ...r, key: typed });
    });

  if (source === "env") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-zinc-500">
          From <Code>{envName}</Code> in the compose file, which wins over this page. Change it there.
        </p>
        <div>
          <button type="button" className={quietBtn} onClick={test} disabled={testing}>
            {testing ? "Testing…" : "Test ErsatzTV"}
          </button>
        </div>
        {result && <Notice tone={result.ok ? "ok" : "error"}>{result.message}</Notice>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <form action={saveErsatztvApiKey} className="flex flex-col gap-3">
        <label className="flex max-w-xl flex-col gap-1 text-sm">
          <span className="text-zinc-600 dark:text-zinc-400">{source ? "New key" : "API key"}</span>
          <input
            name="apiKey"
            type="password"
            autoComplete="off"
            value={key}
            onChange={(e) => setKey(e.target.value)}
            className={inputCls}
          />
          <span className="text-xs text-zinc-500">
            Test it, then save. Or set <Code>{envName}</Code> in the compose file instead.
          </span>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={quietBtn} onClick={test} disabled={testing || (!typed && !source)}>
            {testing ? "Testing…" : typed ? "Test this key" : "Test the saved key"}
          </button>
          <button type="submit" className={primaryBtn} disabled={!tested} title={tested ? undefined : "Test the key first"}>
            Save key
          </button>
          {!tested && typed && <span className="text-xs text-zinc-500">Save unlocks once ErsatzTV accepts this key.</span>}
        </div>
      </form>
      {result && (
        <Notice tone={result.ok ? "ok" : "error"}>
          {result.message}
          {result.key && result.key !== typed && " (for a different key than the one in the field now)"}
        </Notice>
      )}
      {source === "settings" && (
        <form action={removeErsatztvApiKey}>
          <Submit tone="danger">Remove the saved key</Submit>
        </form>
      )}
    </div>
  );
}
