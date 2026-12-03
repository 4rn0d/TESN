import fs from "node:fs";
import path from "node:path";
import { connection, type NextRequest } from "next/server";
import { readSessionUser } from "@/auth/session";
import { loadConfig } from "@/config/store";

/** The renderer, from renderer/ (copied into the image): read at request time. */
function rendererSource(): string {
  const dir = process.env.TESN_RENDERER_DIR ?? path.join(process.cwd(), "renderer");
  return fs.readFileSync(path.join(/*turbopackIgnore: true*/ dir, "tesn_render.py"), "utf8");
}

const wrapper = (number: string) => `# TESN renderer for channel ${number}: ErsatzTV scripted schedule "tesn_render_${number}".
# All the work is in tesn_render.py (same folder); see its header.
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from tesn_render import hooks  # noqa: E402

define_content, reset_playout, build_playout = hooks("${number}")
`;

// /ersatztv/files/tesn_render.py and /ersatztv/files/tesn_render_<number>.py (signed in only).
export async function GET(_req: NextRequest, ctx: RouteContext<"/ersatztv/files/[file]">) {
  await connection();
  if (!(await readSessionUser())) return Response.json({ error: "unauthorized" }, { status: 401 });
  const { file } = await ctx.params;
  let body: string;
  if (file === "tesn_render.py") {
    try {
      body = rendererSource();
    } catch (e) {
      return new Response(`renderer not found: ${(e as Error).message}`, { status: 500 });
    }
  } else {
    const m = /^tesn_render_(\d+)\.py$/.exec(file);
    if (!m || !loadConfig().channels.some((c) => c.number === m[1])) return new Response("not found", { status: 404 });
    body = wrapper(m[1]);
  }
  return new Response(body, {
    headers: { "content-type": "text/x-python; charset=utf-8", "content-disposition": `attachment; filename="${file}"` },
  });
}
