import Image from "next/image";
import Link from "next/link";
import logo from "./tesn-logo.png";
import { Suspense, type ReactNode } from "react";
import { TabList, Tabs, type Tab } from "./tabs";

// ---- auth pages -------------------------------------------------------------

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16 font-sans">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex items-end gap-2">
          <Image src={logo} alt="TESN" className="h-7 w-auto" loading="eager" />
          <span className="text-xs font-medium uppercase leading-none tracking-wider text-zinc-500">Control</span>
        </div>
        <h1 className="mb-5 mt-1 text-xl font-semibold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  );
}

export const PASSWORD_ERRORS: Record<string, string> = {
  username: "Enter a username.",
  short: "The password must be at least 10 characters.",
  match: "The two passwords don't match.",
  current: "The current password is wrong.",
};

// ---- build ----------------------------------------------------------------------

const CHANNEL_CLS: Record<string, string> = {
  dev: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  main: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
};

/** What this build is (next.config.ts): nothing for a release, else DEV / MAIN / PR / LOCAL, so a test instance is obvious. */
export function BuildBadge() {
  const channel = process.env.TESN_CHANNEL ?? "local";
  if (channel === "release") return null;
  const branch = process.env.TESN_BRANCH;
  return (
    <span
      title={`${channel} build${branch ? ` of ${branch}` : ""}, built ${process.env.TESN_BUILT_AT}`}
      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase leading-none tracking-wider ${
        CHANNEL_CLS[channel] ?? "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300"
      }`}
    >
      {channel}
    </span>
  );
}

// ---- page structure ----------------------------------------------------------

export function Page({
  title,
  intro,
  back,
  badges,
  actions,
  tabs,
  children,
}: {
  title: ReactNode;
  intro?: ReactNode;
  /** Breadcrumb to the parent page. */
  back?: { href: string; label: string };
  badges?: ReactNode;
  actions?: ReactNode;
  /** Sub-pages, shown under the title (see tabs.tsx). */
  tabs?: Tab[];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <header className={`flex flex-col gap-1.5 ${tabs ? "border-b border-zinc-200 dark:border-zinc-800" : ""}`}>
        {back && (
          <Link href={back.href} className="w-fit text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100">
            ← {back.label}
          </Link>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
            {badges}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
        {intro && <p className="max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">{intro}</p>}
        {tabs && (
          <div className="mt-3">
            <Suspense fallback={<TabList tabs={tabs} />}>
              <Tabs tabs={tabs} />
            </Suspense>
          </div>
        )}
      </header>
      {children}
    </div>
  );
}

export function Section({
  title,
  intro,
  children,
  actions,
  id,
}: {
  title: ReactNode;
  intro?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className="scroll-mt-6 rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {intro && <p className="mt-0.5 max-w-3xl text-sm text-zinc-500">{intro}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

// ---- lists ------------------------------------------------------------------------

type Tone = "ok" | "warn" | "muted" | "info" | "error";
const badgeCls: Record<Tone, string> = {
  ok: "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300",
  warn: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300",
  error: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  info: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300",
  muted: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300",
};

export function Badge({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={`inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${badgeCls[tone]}`}>
      {children}
    </span>
  );
}

/** A bordered list of rows (ListRow, Disclosure, or anything). */
export function List({ children, empty }: { children: ReactNode; empty?: ReactNode }) {
  const items = Array.isArray(children) ? children.flat().filter(Boolean) : children ? [children] : [];
  if (items.length === 0 && empty) return <p className="text-sm text-zinc-500">{empty}</p>;
  return (
    <div className="divide-y divide-zinc-200 overflow-hidden rounded-lg border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
      {children}
    </div>
  );
}

/** One clickable row leading to an item's own page. */
export function ListRow({
  href,
  title,
  meta,
  badges,
  aside,
}: {
  href: string;
  title: ReactNode;
  meta?: ReactNode;
  badges?: ReactNode;
  /** Controls kept outside the link (e.g. move buttons). */
  aside?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2 bg-white pr-2 hover:bg-zinc-50 dark:bg-zinc-950 dark:hover:bg-zinc-900">
      <Link href={href} className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{title}</span>
            {badges}
          </div>
          {meta && <div className="mt-0.5 truncate text-sm text-zinc-500">{meta}</div>}
        </div>
        <span aria-hidden className="text-zinc-400">
          ›
        </span>
      </Link>
      {aside}
    </div>
  );
}

/** A row that opens in place to edit it. */
export function Disclosure({
  title,
  meta,
  badges,
  open,
  children,
}: {
  title: ReactNode;
  meta?: ReactNode;
  badges?: ReactNode;
  open?: boolean;
  children: ReactNode;
}) {
  return (
    <details open={open} className="group bg-white dark:bg-zinc-950">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-zinc-50 dark:hover:bg-zinc-900 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-zinc-400 transition-transform group-open:rotate-90">
          ›
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{title}</span>
            {badges}
          </div>
          {meta && <div className="mt-0.5 truncate text-sm text-zinc-500">{meta}</div>}
        </div>
      </summary>
      <div className="border-t border-zinc-200 bg-zinc-50/50 px-4 py-4 dark:border-zinc-800 dark:bg-zinc-900/30">{children}</div>
    </details>
  );
}

/** Destructive actions, kept apart at the bottom of an item's page. */
export function DangerZone({ children }: { children: ReactNode }) {
  return (
    <section className="rounded-xl border border-red-200 p-5 dark:border-red-950">
      <h2 className="mb-3 text-sm font-semibold text-red-700 dark:text-red-400">Danger zone</h2>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </section>
  );
}

/** Two-column label / value list. */
export function Facts({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-sm">
      {items.map(([k, v], i) => (
        <div key={i} className="contents">
          <dt className="text-zinc-500">{k}</dt>
          <dd className="min-w-0 break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export const Loading = () => <p className="text-sm text-zinc-500">Loading…</p>;

// ---- feedback ----------------------------------------------------------------

export function Notice({ tone, children }: { tone: "error" | "ok" | "warn"; children: ReactNode }) {
  const cls = {
    error: "border-red-300 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200",
    ok: "border-green-300 bg-green-50 text-green-800 dark:border-green-900 dark:bg-green-950 dark:text-green-200",
    warn: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200",
  }[tone];
  return <div className={`rounded-md border px-3 py-2 text-sm ${cls}`}>{children}</div>;
}

/** ?saved=… / ?error=… set by the config actions' redirect. */
export function Flash({ saved, error }: { saved?: string | string[]; error?: string | string[] }) {
  const err = Array.isArray(error) ? error[0] : error;
  const ok = Array.isArray(saved) ? saved[0] : saved;
  if (err) {
    const lines = err.split("\n");
    return (
      <Notice tone="error">
        <p className="font-medium">Not saved:</p>
        <ul className="mt-1 list-disc pl-5">
          {lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </Notice>
    );
  }
  if (ok) return <Notice tone="ok">{ok === "1" ? "Saved." : ok}</Notice>;
  return null;
}

// ---- form controls -------------------------------------------------------------

const inputCls =
  "w-full rounded-md border border-zinc-300 bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-zinc-500 dark:border-zinc-700";

type FieldProps = {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  defaultValue?: string | number | null;
  required?: boolean;
  hint?: ReactNode;
  placeholder?: string;
  mono?: boolean;
  min?: number;
  max?: number;
  className?: string;
};

export function Field({
  label,
  type = "text",
  required = true,
  hint,
  mono,
  defaultValue,
  className,
  ...rest
}: FieldProps) {
  return (
    <label className={`flex flex-col gap-1 text-sm ${className ?? ""}`}>
      <span className="text-zinc-600 dark:text-zinc-400">{label}</span>
      <input
        type={type}
        required={required}
        defaultValue={defaultValue ?? undefined}
        className={`${inputCls} ${mono ? "font-mono" : ""}`}
        {...rest}
      />
      {hint && <span className="text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function TextArea({
  label,
  name,
  defaultValue,
  rows = 3,
  hint,
  required = false,
  mono = true,
}: {
  label: string;
  name: string;
  defaultValue?: string;
  rows?: number;
  hint?: ReactNode;
  required?: boolean;
  mono?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-zinc-600 dark:text-zinc-400">{label}</span>
      <textarea
        name={name}
        rows={rows}
        required={required}
        defaultValue={defaultValue}
        className={`${inputCls} ${mono ? "font-mono text-xs" : ""}`}
      />
      {hint && <span className="text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Select({
  label,
  name,
  options,
  defaultValue,
  hint,
}: {
  label: string;
  name: string;
  options: readonly (string | { value: string; label: string })[];
  defaultValue?: string;
  hint?: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-zinc-600 dark:text-zinc-400">{label}</span>
      <select name={name} defaultValue={defaultValue} className={inputCls}>
        {options.map((o) => {
          const { value, label } = typeof o === "string" ? { value: o, label: o } : o;
          return (
            <option key={value} value={value}>
              {label}
            </option>
          );
        })}
      </select>
      {hint && <span className="text-xs text-zinc-500">{hint}</span>}
    </label>
  );
}

export function Check({
  label,
  name,
  value = "on",
  defaultChecked,
  disabled,
}: {
  label: ReactNode;
  name: string;
  value?: string;
  defaultChecked?: boolean;
  disabled?: boolean;
}) {
  return (
    <label className={`flex items-center gap-2 text-sm ${disabled ? "opacity-50" : ""}`}>
      <input type="checkbox" name={name} value={value} defaultChecked={defaultChecked} disabled={disabled} />
      <span>{label}</span>
    </label>
  );
}

export function Hidden({ name, value }: { name: string; value: string | number }) {
  return <input type="hidden" name={name} value={value} />;
}

export function Submit({
  children,
  tone = "primary",
  formAction,
}: {
  children: ReactNode;
  tone?: "primary" | "quiet" | "danger";
  /** A different Server Action for this button (several buttons, one form). */
  formAction?: (f: FormData) => Promise<void>;
}) {
  const cls = {
    primary:
      "bg-zinc-900 text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300",
    quiet:
      "border border-zinc-300 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-900",
    danger: "text-red-700 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950",
  }[tone];
  return (
    <button type="submit" formAction={formAction} className={`rounded-md px-3 py-1.5 text-sm font-medium ${cls}`}>
      {children}
    </button>
  );
}

export function Grid({ cols = 3, children }: { cols?: 2 | 3 | 4 | 6; children: ReactNode }) {
  const cls = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-3", 4: "sm:grid-cols-4", 6: "sm:grid-cols-6" }[cols];
  return <div className={`grid grid-cols-1 gap-3 ${cls}`}>{children}</div>;
}

export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.85em] dark:bg-zinc-900">{children}</code>;
}
