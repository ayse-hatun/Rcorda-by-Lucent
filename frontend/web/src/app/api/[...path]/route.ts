import { NextRequest } from "next/server";

import { ACCESS_COOKIE } from "@/lib/server-api";

const BACKEND = (
  process.env.API_INTERNAL_URL ||
  process.env.NEXT_PUBLIC_API_BASE_URL ||
  "http://localhost:8000"
).replace(/\/+$/, "");

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const FORWARDED_REQUEST_HEADERS = ["accept", "content-type", "authorization"];
const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "content-disposition",
  "content-length",
  "etag",
  "last-modified",
];

async function proxy(request: NextRequest, segments: string[]) {
  if (segments.some((segment) => segment === ".." || segment === ".")) {
    return Response.json({ detail: "Invalid path." }, { status: 400 });
  }

  const target = new URL(
    `${BACKEND}/${segments.map(encodeURIComponent).join("/")}`
  );
  target.search = request.nextUrl.search;

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  // Inject the Authorization header from the access-token cookie unless the
  // caller already supplied one. The full cookie jar is forwarded so the
  // refresh-cookie endpoints (/v1/auth/refresh, /v1/auth/logout) work.
  if (!headers.has("authorization")) {
    const accessToken = request.cookies.get(ACCESS_COOKIE)?.value;
    if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
  }
  const cookieHeader = request.headers.get("cookie");
  if (cookieHeader) headers.set("cookie", cookieHeader);

  const hasBody = !["GET", "HEAD"].includes(request.method);
  let body: ArrayBuffer | undefined;
  if (hasBody) {
    body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: "no-store",
      redirect: "manual",
    });
  } catch (error) {
    return Response.json(
      {
        detail: "The Recorda API is unreachable.",
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 502 }
    );
  }

  const responseHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  responseHeaders.set("Cache-Control", "no-store");
  // Forward backend Set-Cookie headers (refresh-token cookie rotation and
  // logout clearing) so the browser keeps them on this origin.
  for (const cookie of upstream.headers.getSetCookie()) {
    responseHeaders.append("set-cookie", cookie);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

type Context = { params: { path: string[] } };

export async function GET(request: NextRequest, { params }: Context) {
  return proxy(request, params.path);
}

export async function POST(request: NextRequest, { params }: Context) {
  return proxy(request, params.path);
}

export async function PATCH(request: NextRequest, { params }: Context) {
  return proxy(request, params.path);
}

export async function PUT(request: NextRequest, { params }: Context) {
  return proxy(request, params.path);
}

export async function DELETE(request: NextRequest, { params }: Context) {
  return proxy(request, params.path);
}
