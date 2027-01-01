import { NextResponse, type NextRequest } from "next/server";
import { apiOrigin, onBehalfOf } from "./lib/api-origin";

const development = process.env.NODE_ENV === "development";

/**
 * Only scripts carrying this response's nonce run, plus the ones those load. Inline styles stay allowed: the overlay
 * and scroll-lock code injects style elements that cannot carry a nonce.
 */
function contentSecurityPolicy(nonce: string, frameAncestors: string) {
  return [
    "default-src 'self'",
    // The development server's error overlay and refresh evaluate code; a production build never does.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors}`,
  ].join("; ");
}

/** The sites that may frame a web form's page; no site for any other page, or when the form cannot be read. */
async function frameAncestors({ nextUrl: { pathname }, headers }: NextRequest) {
  const publicId = /^\/f\/([A-Za-z0-9_-]{22})\/?$/.exec(pathname)?.[1];
  if (!publicId) return "'none'";
  try {
    const answer = await fetch(`${apiOrigin()}/public/forms/${publicId}`, { cache: "no-store", headers: onBehalfOf(headers), signal: AbortSignal.timeout(5000) });
    if (!answer.ok) return "'none'";
    const { data } = (await answer.json()) as { data: { allowedOrigins: string[] } };
    // The API saves plain https origins only; anything else could add a directive of its own.
    return data.allowedOrigins.filter((origin) => /^https:\/\/[a-z0-9.:[\]-]+$/i.test(origin)).join(" ") || "'none'";
  } catch {
    return "'none'";
  }
}

async function page(request: NextRequest) {
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()), await frameAncestors(request));
  // Next.js reads the nonce from the request's policy and puts it on every script it renders.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (!pathname.startsWith("/api/") && !/^\/public\/(forms|quotes|booking-pages|bookings)\//.test(pathname)) return page(request);
  return NextResponse.rewrite(new URL(`${pathname}${search}`, apiOrigin()));
}

export const config = {
  matcher: [
    // Pages. Build assets need no policy of their own.
    "/((?!api/|_next/).*)",
    "/api/v1/auth/csrf",
    "/api/v1/auth/register",
    "/api/v1/auth/verify",
    "/api/v1/auth/login",
    "/api/v1/auth/demo",
    "/api/v1/auth/forgot-password",
    "/api/v1/auth/reset-password",
    "/api/v1/auth/refresh",
    "/api/v1/auth/logout",
    "/api/v1/auth/me",
    "/api/v1/auth/mfa/:path*",
    "/api/v1/platform",
    "/api/v1/workspaces",
    "/api/v1/workspaces/:path*",
    "/api/v1/oauth/:path*",
    "/api/v1/billing/plans",
    "/api/v1/invitations/preview",
    "/api/v1/invitations/accept",
    "/api/v1/invitations/join",
  ],
};
