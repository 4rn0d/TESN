import { headers } from "next/headers";

/** TESN Control's URL as the request reached it: what ErsatzTV uses (render.json, relays). */
export async function appBaseUrl() {
  const h = await headers();
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
