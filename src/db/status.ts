import { getDb, dbPath } from "./index";

export type DbStatus =
  | { ok: true; path: string; migrations: number; lastMigrationAt: string | null }
  | { ok: false; path: string; error: string };

export function getDbStatus(): DbStatus {
  try {
    const row = getDb()
      .$client.prepare(
        "SELECT count(*) AS n, max(created_at) AS last FROM __drizzle_migrations",
      )
      .get() as { n: number; last: number | null };
    return {
      ok: true,
      path: dbPath,
      migrations: row.n,
      lastMigrationAt: row.last ? new Date(Number(row.last)).toISOString() : null,
    };
  } catch (err) {
    return { ok: false, path: dbPath, error: err instanceof Error ? err.message : String(err) };
  }
}
