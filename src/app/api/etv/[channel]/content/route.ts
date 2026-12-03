import { connection, type NextRequest } from "next/server";
import { loadConfig } from "@/config/store";
import { contentFor } from "@/runtime/plan-service";
import { checkServiceToken, unauthorized } from "@/runtime/token";

// For tesn_render.py's define_content: the pools to declare (relays included)
// and the day grid it falls back to when the app can't be reached.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/etv/[channel]/content">) {
  await connection();
  if (!checkServiceToken(req)) return unauthorized();
  const { channel } = await ctx.params;
  const content = contentFor(loadConfig(), channel);
  if (!content) return Response.json({ error: `channel ${channel} isn't configured in TESN Control` }, { status: 404 });
  return Response.json(content);
}
