import { connection, type NextRequest } from "next/server";
import { fetchErsatztvXmltv } from "@/runtime/ersatztv";
import { planWindow } from "@/runtime/plan-service";
import { checkServiceToken, unauthorized } from "@/runtime/token";
import { videoIndex } from "@/runtime/video-index";
import { rewriteXmltv } from "@/runtime/xmltv";

// The guide for Jellyfin: ErsatzTV's XMLTV with TESN's live programmes
// rewritten (src/runtime/xmltv.ts). /xmltv.xml?token=<service token>
export async function GET(req: NextRequest) {
  await connection();
  if (!checkServiceToken(req)) return unauthorized();
  let source: string;
  try {
    source = await fetchErsatztvXmltv();
  } catch (e) {
    return new Response(`ErsatzTV guide unavailable: ${(e as Error).message}`, { status: 502 });
  }
  const now = Date.now();
  const { doc, plan } = planWindow(now - 24 * 3600_000, now + 4 * 24 * 3600_000);
  const { xml } = rewriteXmltv(source, plan, await videoIndex(doc.settings.videosDir));
  return new Response(xml, { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "no-store" } });
}
