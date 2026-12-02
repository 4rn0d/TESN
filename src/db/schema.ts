import { sql } from "drizzle-orm";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

const now = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

// P1 adds the config tables (event, feed, channel, pool, ...) from the build plan.
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull().default(now),
});

// Login is method-agnostic: password today, OIDC later (optional, configurable).
// passwordHash is null for accounts that only sign in through an external provider.
export const user = sqliteTable("user", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash"),
  createdAt: text("created_at").notNull().default(now),
});

// The cookie holds a random token; only its SHA-256 is stored here.
export const session = sqliteTable("session", {
  id: text("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  method: text("method").notNull().default("password"),
  createdAt: text("created_at").notNull().default(now),
  expiresAt: text("expires_at").notNull(),
});
