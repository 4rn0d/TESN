import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    // one SQLite file per test file; tests in a file share the module cache
    pool: "forks",
    isolate: true,
  },
});
