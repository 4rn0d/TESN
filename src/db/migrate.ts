import path from "node:path";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { getDb, getDbPath } from "./index";

export function getMigrationsFolder(): string {
  return path.resolve(
    /*turbopackIgnore: true*/ process.env.TESN_MIGRATIONS_DIR ?? path.join(process.cwd(), "drizzle"),
  );
}

export function runMigrations() {
  const started = Date.now();
  migrate(getDb(), { migrationsFolder: getMigrationsFolder() });
  console.log(`[tesn] migrations applied to ${getDbPath()} in ${Date.now() - started} ms`);
}
