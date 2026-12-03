import type { ReactNode } from "react";

// ---- auth pages -------------------------------------------------------------

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="flex flex-1 items-center justify-center px-6 py-16 font-sans">
      <div className="w-full max-w-sm rounded-xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">TESN Control</p>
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

// ---- page structure ----------------------------------------------------------

export function Page({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {intro && <p className="mt-1 max-w-3xl text-sm text-zinc-600 dark:text-zinc-400">{intro}</p>}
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
}: {
  title: string;
  intro?: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-950">
      <div className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {intro && <p className="mt-0.5 text-sm text-zinc-500">{intro}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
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
  return <div className={`mb-4 rounded-md border px-3 py-2 text-sm ${cls}`}>{children}</div>;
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
