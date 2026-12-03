import { NextRequest, NextResponse } from "next/server";

import { ACCESS_COOKIE } from "@/lib/server-api";

/**
 * Access-token session exchange for the Recorda dashboard.
 *
 * The browser obtains a short-lived JWT access token from the backend
 * (via POST /api/v1/auth/login or /api/v1/auth/refresh) and posts it here.
 * The token is then stored in an HttpOnly cookie so both the API proxy
 * route handlers and server components can authenticate without the token
 * ever being readable by page JavaScript. Refresh tokens never touch this
 * origin's JavaScript - they live in the backend's HttpOnly cookie.
 */

const ACCESS_COOKIE_MAX_AGE_SECONDS = 15 * 60;

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  let payload: { access_token?: unknown };
  try {
    payload = await request.json();
  } catch {
    return Response.json({ detail: "Invalid JSON body." }, { status: 400 });
  }
  const accessToken = payload.access_token;
  if (typeof accessToken !== "string" || accessToken.length === 0) {
    return Response.json(
      { detail: "access_token is required." },
      { status: 400 }
    );
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: accessToken,
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.APP_ENV === "production",
    maxAge: ACCESS_COOKIE_MAX_AGE_SECONDS,
  });
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set({
    name: ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: process.env.APP_ENV === "production",
    maxAge: 0,
  });
  return response;
}
