import { connection, type NextRequest } from "next/server";
import { parsePoolStatus, servePlan } from "@/runtime/plan-service";
import { checkServiceToken, unauthorized } from "@/runtime/token";

const MAX_WINDOW_MS = 8 * 24 * 3600_000;

// For tesn_render.py's build_playout: the steps from the build's current time
// to its finish time (ISO with offset), plus a version it logs. `pools`
// (optional): what each declared pool had at this build, for the Pools page.
export async function GET(req: NextRequest, ctx: RouteContext<"/api/etv/[channel]/plan">) {
  await connection();
  if (!checkServiceToken(req)) return unauthorized();
  const { channel } = await ctx.params;
  const q = req.nextUrl.searchParams;
  const from = Date.parse(q.get("from") ?? "");
  const to = Date.parse(q.get("to") ?? "");
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(q.get("from") ?? "") || !/[zZ]|[+-]\d\d:?\d\d$/.test(q.get("to") ?? ""))
    return Response.json({ error: "from and to must be ISO times with an offset" }, { status: 400 });
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from || to - from > MAX_WINDOW_MS)
    return Response.json({ error: "from/to: invalid window (max 8 days)" }, { status: 400 });
  const plan = servePlan(channel, from, to, undefined, parsePoolStatus(q.get("pools")));
  if (!plan) return Response.json({ error: `channel ${channel} isn't configured in TESN Control` }, { status: 404 });
  return Response.json(plan);
}
