import { connection, type NextRequest } from "next/server";
import { readSessionUser } from "@/auth/session";
import { toJson, toYaml } from "@/config/io";
import { loadConfig } from "@/config/store";

export async function GET(req: NextRequest) {
  await connection();
  if (!(await readSessionUser())) return Response.json({ error: "unauthorized" }, { status: 401 });
  const json = req.nextUrl.searchParams.get("format") === "json";
  const doc = loadConfig();
  const stamp = new Date().toISOString().slice(0, 10);
  return new Response(json ? toJson(doc) : toYaml(doc), {
    headers: {
      "content-type": json ? "application/json; charset=utf-8" : "application/yaml; charset=utf-8",
      "content-disposition": `attachment; filename="tesn-config-${stamp}.${json ? "json" : "yaml"}"`,
    },
  });
}
