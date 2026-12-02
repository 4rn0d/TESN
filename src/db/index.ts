import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

export const dbPath = path.resolve(/*turbopackIgnore: true*/ process.env.TESN_DB_PATH ?? "./data/tesn.db");

type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

// One connection per server process, kept across dev hot reloads.
const globalForDb = globalThis as unknown as { tesnDb?: Db };

export function getDb(): Db {
  if (!globalForDb.tesnDb) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const sqlite = new Database(dbPath);
    sqlite.pragma("journal_mode = WAL");
    sqlite.pragma("foreign_keys = ON");
    sqlite.pragma("busy_timeout = 5000");
    globalForDb.tesnDb = drizzle(sqlite, { schema });
  }
  return globalForDb.tesnDb;
}
