import type { Tab } from "@/app/tabs";

// The tabs of each sidebar entry. A tab is a URL of its own; the sidebar
// highlights its entry for every URL under it.

export const EVENTS_TABS: Tab[] = [
  { href: "/events", label: "Events" },
  { href: "/events/rules", label: "Classification rules" },
];

export const LIBRARY_TABS: Tab[] = [
  { href: "/library/pools", label: "Pools" },
  { href: "/library/shows", label: "Shows" },
  { href: "/library/graphics", label: "Graphics" },
];

export const ERSATZTV_TABS: Tab[] = [
  { href: "/ersatztv", label: "Status" },
  { href: "/ersatztv/setup", label: "Setup" },
];

export const SETTINGS_TABS: Tab[] = [
  { href: "/settings", label: "General" },
  { href: "/settings/import", label: "Import / export" },
];

export type ChannelTab = "live" | "schedule" | "pools" | "settings";

export const channelHref = (number: string, tab: ChannelTab = "live") =>
  tab === "live" ? `/channels/${number}` : `/channels/${number}/${tab}`;

export const channelTabs = (number: string, counts: Partial<Record<ChannelTab, { n: number; warn?: boolean }>> = {}): Tab[] =>
  (
    [
      ["live", "Live broadcasts"],
      ["schedule", "Schedule"],
      ["pools", "Pools"],
      ["settings", "Settings"],
    ] as const
  ).map(([tab, label]) => ({ href: channelHref(number, tab), label, count: counts[tab]?.n, warn: counts[tab]?.warn }));
