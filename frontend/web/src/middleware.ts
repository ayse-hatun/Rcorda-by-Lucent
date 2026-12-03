import { NextRequest, NextResponse } from "next/server";

/**
 * Auth middleware for the Recorda dashboard.
 *
 * - Guards dashboard pages: unauthenticated visitors are redirected to
 *   /login.
 * - Silent refresh: when the short-lived access-token cookie is missing but
 *   a valid refresh cookie exists, the backend is asked to rotate it. The
 *   new access token is written into a request header (visible to server
 *   components of the same render) and persisted as an HttpOnly cookie.
 *
 * API route handlers (/api/*) are deliberately not matched here - the proxy
 * injects the Authorization header from the access cookie and the client
 * apiFetch() helper performs refresh-and-retry on 401 responses.
 */

const BACKEND = (
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

const ACCESS_COOKIE = "recorda_access_token";
const REFRESH_COOKIE = "recorda_refresh_token";

const PROTECTED_PATH = /^\/(app|cases|upload|documents|exceptions|admin)(\/|$)/;

function loginRedirect(request: NextRequest): NextResponse {
  const login = new URL("/login", request.url);
  const next = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (next && next !== "/") {
    login.searchParams.set("next", next);
  }
  return NextResponse.redirect(login);
}

export async function middleware(request: NextRequest) {
  const isProtected = PROTECTED_PATH.test(request.nextUrl.pathname);
  const access = request.cookies.get(ACCESS_COOKIE)?.value;
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;

  if (isProtected && !access && !refresh) {
    return loginRedirect(request);
  }

  if (isProtected && !access && refresh) {
    try {
      const upstream = await fetch(`${BACKEND}/v1/auth/refresh`, {
        method: "POST",
        headers: { cookie: request.headers.get("cookie") ?? "" },
        cache: "no-store",
      });
      if (!upstream.ok) {
        const response = loginRedirect(request);
        response.cookies.delete(REFRESH_COOKIE);
        return response;
      }
      const body = (await upstream.json()) as { access_token?: string };
      if (!body.access_token) {
        return loginRedirect(request);
      }

      // Expose the fresh token to server components of this same request.
      const requestHeaders = new Headers(request.headers);
      requestHeaders.set("x-recorda-access-token", body.access_token);

      const response = NextResponse.next({ request: { headers: requestHeaders } });
      response.cookies.set({
        name: ACCESS_COOKIE,
        value: body.access_token,
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: process.env.APP_ENV === "production",
        maxAge: 15 * 60,
      });
      // Persist the rotated refresh cookie returned by the backend.
      for (const cookie of upstream.headers.getSetCookie()) {
        response.headers.append("set-cookie", cookie);
      }
      return response;
    } catch {
      return loginRedirect(request);
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/app/:path*",
    "/cases/:path*",
    "/upload/:path*",
    "/documents/:path*",
    "/exceptions/:path*",
    "/admin/:path*",
  ],
};
