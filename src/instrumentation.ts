// Runs once per server start, before the first request is served.
// Migrations run here so a new image upgrades the database on deploy (P0 gate).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { runMigrations } = await import("./db/migrate");
  runMigrations();
  const { bootstrapAuth } = await import("./auth/bootstrap");
  await bootstrapAuth();
  // P3 worker: vlrggapi refresh, live-end watch, resets after a plan change
  const { startWorker } = await import("./runtime/worker");
  startWorker();
}
