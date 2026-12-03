import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@/auth/constants";

// Cheap gate only: is there a session cookie at all? The real check
// (token valid, not expired) is requireUser() on the server.
export function proxy(req: NextRequest) {
  if (req.cookies.has(SESSION_COOKIE)) return NextResponse.next();
  if (req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = new URL("/login", req.url);
  const next = req.nextUrl.pathname + req.nextUrl.search;
  if (next !== "/") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  // Public: login/setup pages, health check (Docker), Next assets.
  // Service-token routes (renderer plan API, XMLTV) check their token themselves.
  matcher: ["/((?!login|setup|api/health|api/etv/|xmltv\\.xml|_next/static|_next/image|favicon.ico).*)"],
};
