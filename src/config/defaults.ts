import type { Classification, LiveWatch, RegionConfig, Settings, Timing } from "./schema";

// Fresh install. Nothing host-specific: a copy of the app runs anywhere.
export const DEFAULT_SETTINGS: Settings = {
  vlrApiUrl: "http://localhost:3002",
  ersatztvUrl: "http://localhost:8409",
  ersatztvApiKeyPath: "/config/api-secrets.json",
  dispatcharrUrl: "",
  remoteStreamsDir: "",
  timezone: "UTC",
};
export const DEFAULT_TIMING: Timing = {
  preshowMinutes: 30,
  boMinutes: { "1": 60, "3": 150, "5": 210 },
  overrunBufferMinutes: 60,
  recapMinutes: 30,
};
export const DEFAULT_LIVE_WATCH: LiveWatch = { offlineChecks: 2, minLiveMinutes: 45 };

// VCT naming as of the 2027 season (plan §2). First matching rule wins, so the
// specific ones ("Qualifier Playoffs") come before the general ones ("Qualifier").
export const DEFAULT_CLASSIFICATION: Classification = {
  include: String.raw`^(VCT \d{4}:|Valorant (Masters|Champions)\b)`,
  minLiveTier: 4,
  tierRules: [
    { pattern: String.raw`Qualifier Playoffs`, tier: 4 },
    { pattern: String.raw`Last Chance`, tier: 4 },
    { pattern: String.raw`LATAM Final`, tier: 4 },
    { pattern: String.raw`Qualifier`, tier: 5 },
    { pattern: String.raw`\bKickoff\b`, tier: 3 },
    { pattern: String.raw`\bCups?\b`, tier: 3 },
    { pattern: String.raw`\bMasters\b`, tier: 2 },
    { pattern: String.raw`\bChampions\b`, tier: 1 },
  ],
};

// Plan §2: Americas > EMEA > Pacific > China; international events above all.
// No broadcasts by default: official channels are site-specific config.
export const DEFAULT_REGIONS: RegionConfig[] = [
  { key: "international", name: "International", rank: 0, pattern: String.raw`\b(Masters|Champions)\b`, broadcasts: [] },
  { key: "americas", name: "Americas", rank: 1, pattern: String.raw`\bAmericas?\b`, broadcasts: [] },
  { key: "emea", name: "EMEA", rank: 2, pattern: String.raw`\bEMEA\b`, broadcasts: [] },
  { key: "pacific", name: "Pacific", rank: 3, pattern: String.raw`\bPacific\b`, broadcasts: [] },
  { key: "china", name: "China", rank: 4, pattern: String.raw`\bChina\b`, broadcasts: [] },
];
