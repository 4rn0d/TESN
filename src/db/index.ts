import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

/** Resolved when called, so TESN_DB_PATH can be set after this module loads. */
export function getDbPath(): string {
  return path.resolve(/*turbopackIgnore: true*/ process.env.TESN_DB_PATH ?? "./data/tesn.db");
}

type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

// One connection per server process (and per DB path), kept across dev hot reloads.
const globalForDb = globalThis as unknown as { tesnDb?: Db; tesnDbPath?: string };

export function getDb(): Db {
  const file = getDbPath();
  if (!globalForDb.tesnDb || globalForDb.tesnDbPath !== file) {
    globalForDb.tesnDb?.$client.close();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const sqlite = new Database(file);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    globalForDb.tesnDb = drizzle(sqlite, { schema });
    globalForDb.tesnDbPath = file;
  }
  return globalForDb.tesnDb;
}
