// Last streamlink verdict per Twitch channel, in memory (shared by the live
// watch, which refreshes it every 2 minutes, and the relay, which reads it).
// A restart just forgets it: the relay then checks once itself.

export type TwitchStatus = { online: boolean; at: number };

const g = globalThis as unknown as { tesnTwitchStatus?: Map<string, TwitchStatus>; tesnTwitchChecks?: Map<string, Promise<boolean | null>> };
const statuses = () => (g.tesnTwitchStatus ??= new Map());
const inFlight = () => (g.tesnTwitchChecks ??= new Map());

export function recordTwitchStatus(channel: string, online: boolean, at = Date.now()) {
  statuses().set(channel, { online, at });
}

export function twitchStatus(channel: string): TwitchStatus | null {
  return statuses().get(channel) ?? null;
}

/**
 * The status when it is at most `maxAgeMs` old, else a check now (one at a
 * time per channel; callers waiting on the same channel share it).
 * null = unknown (streamlink missing or unclear).
 */
export async function freshTwitchStatus(
  channel: string,
  maxAgeMs: number,
  check: (channel: string) => Promise<{ online: boolean | null }>,
  now = Date.now(),
): Promise<boolean | null> {
  const s = twitchStatus(channel);
  if (s && now - s.at <= maxAgeMs) return s.online;
  let p = inFlight().get(channel);
  if (!p) {
    p = check(channel)
      .then(({ online }) => {
        if (online !== null) recordTwitchStatus(channel, online);
        return online;
      })
      .catch(() => null)
      .finally(() => inFlight().delete(channel));
    inFlight().set(channel, p);
  }
  return p;
}
