import path from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getDb, dbPath } from "./index";

export const migrationsFolder = path.resolve(/*turbopackIgnore: true*/
  process.env.TESN_MIGRATIONS_DIR ?? path.join(process.cwd(), "drizzle"),
);

export function runMigrations() {
  const started = Date.now();
  migrate(getDb(), { migrationsFolder });
  console.log(`[tesn] migrations applied to ${dbPath} in ${Date.now() - started} ms`);
}
