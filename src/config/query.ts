// ErsatzTV search queries (Lucene syntax): a builder for the common shape, and
// a syntax check that runs as you type. Pure and import-free: the pool form
// uses it in the browser.

export const RELEASED_UNITS = ["days", "weeks", "months", "years"] as const;
export type ReleasedUnit = (typeof RELEASED_UNITS)[number];

/** What the builder edits: `(libraries…) AND title AND released AND extra`. */
export type QueryParts = {
  libraries: string[];
  title: string;
  /** released_inthelast, e.g. { n: 7, unit: "days" }; null = any time. */
  released: { n: number; unit: ReleasedUnit } | null;
  /** Anything else, kept as written. */
  extra: string;
};

export const EMPTY_PARTS: QueryParts = { libraries: [], title: "", released: null, extra: "" };

const quote = (v: string) => `"${v.replace(/"/g, "")}"`;

/** Splits at a top-level operator (outside quotes and parentheses). */
function splitTop(q: string, op: "AND" | "OR"): string[] {
  const out: string[] = [];
  let depth = 0;
  let inQuote = false;
  let start = 0;
  const sep = ` ${op} `;
  for (let i = 0; i < q.length; i++) {
    const ch = q[i];
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === "(") depth++;
    else if (!inQuote && ch === ")") depth--;
    else if (!inQuote && depth === 0 && q.startsWith(sep, i)) {
      out.push(q.slice(start, i).trim());
      start = i + sep.length;
      i += sep.length - 1;
    }
  }
  out.push(q.slice(start).trim());
  return out.filter(Boolean);
}

/** "(a OR b)" → "a OR b", only when the parentheses wrap the whole text. */
function unwrap(q: string): string {
  const t = q.trim();
  if (!t.startsWith("(") || !t.endsWith(")")) return t;
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '"') inQuote = !inQuote;
    else if (!inQuote && ch === "(") depth++;
    else if (!inQuote && ch === ")" && --depth === 0 && i < t.length - 1) return t;
  }
  return t.slice(1, -1).trim();
}

const LIBRARY = /^library_name:"([^"]+)"$/;
const TITLE = /^title:"([^"]+)"$/;
const RELEASED = /^released_inthelast:"(\d+) (day|week|month|year)s?"$/;

/** library_name:"A" OR library_name:"B" (optionally in parentheses) → ["A", "B"]; anything else → null. */
function libraryList(clause: string): string[] | null {
  const terms = splitTop(unwrap(clause), "OR");
  const names = terms.map((t) => LIBRARY.exec(t)?.[1]);
  return names.every((n): n is string => !!n) ? names : null;
}

/** The builder's view of a query. Clauses it doesn't know end up in `extra`, unchanged. */
export function parseQuery(query: string): QueryParts {
  const parts: QueryParts = { libraries: [], title: "", released: null, extra: "" };
  const extra: string[] = [];
  for (const clause of splitTop(query.trim(), "AND")) {
    const libs = parts.libraries.length ? null : libraryList(clause);
    const title = TITLE.exec(clause);
    const released = RELEASED.exec(clause);
    if (libs) parts.libraries = libs;
    else if (title && !parts.title) parts.title = title[1];
    else if (released && !parts.released) parts.released = { n: Number(released[1]), unit: `${released[2]}s` as ReleasedUnit };
    else extra.push(clause);
  }
  parts.extra = extra.join(" AND ");
  return parts;
}

/** The query for the builder's fields. */
export function buildQuery(p: QueryParts): string {
  const clauses: string[] = [];
  const libs = p.libraries.map((l) => l.trim()).filter(Boolean);
  const many = libs.length > 1;
  const rest = !!(p.title.trim() || p.released || p.extra.trim());
  if (libs.length) {
    const list = libs.map((l) => `library_name:${quote(l)}`).join(" OR ");
    clauses.push(many && rest ? `(${list})` : list);
  }
  if (p.title.trim()) clauses.push(`title:${quote(p.title.trim())}`);
  if (p.released && p.released.n > 0) clauses.push(`released_inthelast:"${p.released.n} ${p.released.unit}"`);
  const extra = p.extra.trim();
  if (extra) clauses.push(clauses.length && splitTop(extra, "OR").length > 1 ? `(${extra})` : extra);
  return clauses.join(" AND ");
}

/** Whether the builder shows the query as it is (else it would rewrite it on the first change). */
export const builderMatches = (query: string) => buildQuery(parseQuery(query)) === query.trim();

/** Fields ErsatzTV searches commonly use: a field one or two letters off one of these is likely a typo. */
const COMMON_FIELDS = [
  "library_name",
  "library_id",
  "title",
  "plot",
  "genre",
  "tag",
  "studio",
  "type",
  "show_title",
  "season_number",
  "episode_number",
  "minutes",
  "released_inthelast",
  "released_notinthelast",
  "released_onthisday",
  "added_inthelast",
  "added_notinthelast",
  "release_date",
  "content_rating",
  "language",
];

function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** Likely mistakes in a search query; empty when it looks fine. Never blocks saving: ErsatzTV has the last word. */
export function checkQuery(query: string): string[] {
  const q = query.trim();
  if (!q) return ["The query is empty."];
  const out: string[] = [];
  const quotes = (q.match(/"/g) ?? []).length;
  if (quotes % 2) out.push("A double quote isn't closed.");
  // parentheses and operators, outside quotes
  const bare = q.replace(/"[^"]*"?/g, '""');
  let depth = 0;
  for (const ch of bare) {
    if (ch === "(") depth++;
    if (ch === ")" && --depth < 0) break;
  }
  if (depth !== 0) out.push(depth > 0 ? "A parenthesis isn't closed." : "There's a ) without its (.");
  const lower = bare.match(/\s(and|or|not)\s/);
  if (lower) out.push(`Operators are upper case: "${lower[1]}" is searched as a word. Use ${lower[1].toUpperCase()}.`);
  if (/^(AND|OR)\s|\s(AND|OR|NOT)$/.test(bare)) out.push("The query starts or ends with an operator.");
  for (const [, field] of bare.matchAll(/(?:^|[\s(])([a-z_]+):/g)) {
    if (COMMON_FIELDS.includes(field)) continue;
    const near = COMMON_FIELDS.find((f) => distance(f, field) <= 2);
    if (near) out.push(`Unknown field "${field}": did you mean ${near}?`);
  }
  for (const [, field, value] of q.matchAll(/((?:released|added)_(?:not)?inthelast):("[^"]*"|\S+)/g))
    if (!/^"\d+ (day|week|month|year)s?"$/.test(value)) out.push(`${field} takes a quoted length, e.g. ${field}:"7 days".`);
  if (/:\s/.test(bare)) out.push("A field is followed by a space: write field:value with nothing in between.");
  return [...new Set(out)];
}
