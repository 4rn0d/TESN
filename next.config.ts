import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// Shown in the sidebar, the overview and /api/health. Baked in at build time:
// a release build gets "0.2.0", a main build "0.1.1+abc1234" (commits after
// 0.1.1), a local build "0.1.1-dev".
const pkgVersion = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
const raw = process.env.TESN_VERSION ?? "";
const version = /^\d+\.\d+\.\d+/.test(raw)
  ? raw
  : /^[0-9a-f]{7,40}$/.test(raw)
    ? `${pkgVersion}+${raw.slice(0, 7)}`
    : `${pkgVersion}-dev`;

const nextConfig: NextConfig = {
  output: "standalone",
  env: { TESN_VERSION: version },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
