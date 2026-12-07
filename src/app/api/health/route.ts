import { connection } from "next/server";
import { getDbStatus } from "@/db/status";

// Public (used by the Docker health check), so it reports status only.
export async function GET() {
  await connection();
  const db = getDbStatus();
  return Response.json(
    {
      app: "tesn-control",
      version: process.env.TESN_VERSION,
      channel: process.env.TESN_CHANNEL,
      db: db.ok ? { ok: true, migrations: db.migrations } : { ok: false },
    },
    { status: db.ok ? 200 : 503 },
  );
}
