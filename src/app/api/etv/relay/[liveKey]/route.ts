import { connection, type NextRequest } from "next/server";
import { allFeeds } from "@/config/schema";
import { loadConfig } from "@/config/store";
import { relayResponse } from "@/runtime/relay";
import { checkServiceToken, unauthorized } from "@/runtime/token";

// The remote stream ErsatzTV plays for a broadcast when Settings → Filler → Ads
// stream is set: ads until its Twitch channel is online, then the live relay
// (src/runtime/relay.ts). /api/etv/relay/<liveKey>?token=<service token>
export async function GET(req: NextRequest, ctx: RouteContext<"/api/etv/relay/[liveKey]">) {
  await connection();
  if (!checkServiceToken(req)) return unauthorized();
  const { liveKey } = await ctx.params;
  const doc = loadConfig();
  const feed = allFeeds(doc).find((f) => f.liveKey === liveKey);
  if (!feed) return Response.json({ error: `no broadcast ${liveKey} in TESN Control` }, { status: 404 });
  return relayResponse({ feed, settings: doc.settings, signal: req.signal });
}
