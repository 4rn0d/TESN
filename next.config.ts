import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// The version shown in the sidebar, the overview and /api/health, baked in at
// build time from what CI passes (Dockerfile build args):
//   release build           0.3.0
//   main / dev build        0.3.0-main.7+e4df364 / 0.3.0-dev.7+e4df364
//                           (7 commits after v0.3.0, at commit e4df364)
//   local (npm run dev)     0.3.0-local.7+e4df364, from this checkout's git
// plus the channel, branch and build time for the sidebar badge.
const pkgVersion = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;

function gitDescribe(): string {
  try {
    return execSync("git describe --tags --match v[0-9]* --long --abbrev=7", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

const inCi = !!process.env.TESN_CHANNEL;
const raw = process.env.TESN_VERSION || (inCi ? "" : gitDescribe());
const channel = process.env.TESN_CHANNEL || "local";
const described = /^v?(\d+\.\d+\.\d+)-(\d+)-g([0-9a-f]+)$/.exec(raw);

function version(): string {
  if (/^\d+\.\d+\.\d+$/.test(raw)) return raw; // a release
  if (described) {
    const [, base, ahead, sha] = described;
    return ahead === "0" && channel === "release" ? base : `${base}-${channel}.${ahead}+${sha}`;
  }
  if (/^[0-9a-f]{7,40}$/.test(raw)) return `${pkgVersion}-${channel}+${raw.slice(0, 7)}`; // no tags reachable
  return `${pkgVersion}-${channel}`;
}

const branch = process.env.TESN_BRANCH || (inCi ? "" : (() => {
  try {
    return execSync("git rev-parse --abbrev-ref HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
})());

const nextConfig: NextConfig = {
  output: "standalone",
  env: {
    TESN_VERSION: version(),
    /** release · main · dev · pr · local */
    TESN_CHANNEL: /^\d+\.\d+\.\d+$/.test(raw) ? "release" : channel,
    TESN_BRANCH: branch,
    TESN_BUILT_AT: process.env.TESN_BUILT_AT || new Date().toISOString().slice(0, 16) + "Z",
  },
  // Pages moved in the navigation redesign: old bookmarks still land.
  redirects: async () => [
    { source: "/regions", destination: "/broadcasts", permanent: false },
    { source: "/regions/:key", destination: "/broadcasts/regions/:key", permanent: false },
    { source: "/rules", destination: "/events/rules", permanent: false },
    { source: "/pools", destination: "/library/pools", permanent: false },
    { source: "/shows", destination: "/library/shows", permanent: false },
    { source: "/graphics", destination: "/library/graphics", permanent: false },
    { source: "/library", destination: "/library/pools", permanent: false },
    { source: "/config", destination: "/settings/import", permanent: false },
  ],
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
