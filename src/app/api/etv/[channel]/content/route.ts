import { connection, type NextRequest } from "next/server";
import { contentFor, planWindow } from "@/runtime/plan-service";
import { checkServiceToken, unauthorized } from "@/runtime/token";

// For tesn_render.py's define_content: the pools to declare (relays included)
// and the day grid it falls back to when the app can't be reached.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/etv/[channel]/content">) {
  await connection();
  if (!checkServiceToken(req)) return unauthorized();
  const { channel } = await ctx.params;
  // the plan's days: pools with {teams} are declared per day (the plan's show steps use them)
  const now = Date.now();
  const { doc, plan } = planWindow(now - 24 * 3600_000, now + 8 * 24 * 3600_000);
  const content = contentFor(doc, channel, plan.days);
  if (!content) return Response.json({ error: `channel ${channel} isn't configured in TESN Control` }, { status: 404 });
  return Response.json(content);
}
