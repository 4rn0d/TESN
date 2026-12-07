import type { Classification, LiveShowsConfig, LiveWatch, RegionConfig, Settings, ShowConfig, Timing } from "./schema";

// Fresh install. Nothing host-specific: a copy of the app runs anywhere.
export const DEFAULT_SETTINGS: Settings = {
  vlrApiUrl: "http://localhost:3002",
  ersatztvUrl: "http://localhost:8409",
  dispatcharrUrl: "",
  remoteStreamsDir: "",
  videosDir: "",
  fillerQuery: "",
  adsStreamUrl: "",
  alignMinutes: 15,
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
  { key: "international", name: "International", rank: 0, pattern: String.raw`\b(Masters|Champions)\b`, broadcasts: [], subregions: [] },
  {
    key: "americas",
    name: "Americas",
    rank: 1,
    pattern: String.raw`\bAmericas?\b`,
    broadcasts: [],
    // The Americas broadcast shows the league and North America only. Brazil
    // and LATAM qualifiers stream on their own channels, in other languages.
    subregions: [
      { key: "na", name: "North America", pattern: String.raw`\bNorth America\b|\bNA\b`, useRegionBroadcasts: true, broadcasts: [] },
      { key: "latam", name: "LATAM", pattern: String.raw`\bLATAM\b|\bLatin America\b`, useRegionBroadcasts: false, broadcasts: [] },
      { key: "brazil", name: "Brazil", pattern: String.raw`\bBrazil\b|\bBrasil\b`, useRegionBroadcasts: false, broadcasts: [] },
    ],
  },
  { key: "emea", name: "EMEA", rank: 2, pattern: String.raw`\bEMEA\b`, broadcasts: [], subregions: [] },
  { key: "pacific", name: "Pacific", rank: 3, pattern: String.raw`\bPacific\b`, broadcasts: [], subregions: [] },
  { key: "china", name: "China", rank: 4, pattern: String.raw`\bChina\b`, broadcasts: [], subregions: [] },
];

// Built-in shows: what the planner aired after live blocks before shows existed.
// Editable like any show (e.g. point the recap at another pool).
const builtIn = (s: Pick<ShowConfig, "key" | "title" | "rundown" | "ending" | "minutes">): ShowConfig => ({
  description: "",
  categories: [],
  breaks: { between: "none", minSeconds: 60, maxSeconds: 90 },
  bumperPool: null,
  when: "always",
  otherwise: null,
  graphics: null,
  ...s,
});
export const DEFAULT_SHOWS: ShowConfig[] = [
  builtIn({ key: "VCT_RECAP", title: "VCT Recap", minutes: 30, rundown: [{ pool: "RECAP", mode: "fill", n: 1, fallback: null }], ending: "ads" }),
  // under the live block's own guide entry ("LIVE · …" is rewritten in the guide), so it stays as published
  builtIn({ key: "POST_GAME", title: "LIVE · {block}", minutes: 60, rundown: [{ pool: "POSTGAME", mode: "fill", n: 1, fallback: null }], ending: "cut" }),
];
export const DEFAULT_LIVE_SHOWS: LiveShowsConfig = { pregame: null, pregameMinutes: 30, recap: "VCT_RECAP", postgame: "POST_GAME" };
