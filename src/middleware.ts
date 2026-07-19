import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth";
import { isSameOriginRequest } from "@/lib/request-security";
import { verifyExternalApkToken } from "@/lib/external-apk-token";

const PUBLIC_PATHS = new Set(["/login", "/api/auth/login"]);

function hasValidExternalApkToken(request: NextRequest): boolean {
  const uploadMatch = request.nextUrl.pathname.match(/^\/api\/uploads\/([^/]+)\/apk$/);
  const debugMatch = request.nextUrl.pathname.match(/^\/api\/debugger\/([^/]+)\/apk$/);
  const tokenSubject = uploadMatch?.[1] ?? (debugMatch ? `debug:${debugMatch[1]}` : null);
  if (!tokenSubject || !["GET", "HEAD"].includes(request.method)) return false;
  return verifyExternalApkToken(
    tokenSubject,
    request.nextUrl.searchParams.get("expires"),
    request.nextUrl.searchParams.get("token"),
  );
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC_PATHS.has(pathname) || hasValidExternalApkToken(request)) {
    if (pathname === "/login" && await verifySession(request.cookies.get(SESSION_COOKIE)?.value)) {
      return NextResponse.redirect(new URL("/", request.url));
    }
    return NextResponse.next();
  }

  if (!await verifySession(request.cookies.get(SESSION_COOKIE)?.value)) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const login = new URL("/login", request.url);
    login.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return NextResponse.redirect(login);
  }
  if (pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
    if (!isSameOriginRequest(request)) {
      return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
    }
  }
  return NextResponse.next();
}

export const runtime = "nodejs";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico)$).*)"],
};
