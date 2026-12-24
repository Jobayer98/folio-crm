import { NextResponse, type NextRequest } from "next/server";

const development = process.env.NODE_ENV === "development";

/** Where this server reaches the console's own port of the API. */
const apiOrigin = () => process.env.OPERATOR_API_URL ?? `http://127.0.0.1:${process.env.OPERATOR_API_PORT ?? "3004"}`;

/**
 * Only scripts carrying this response's nonce run, plus the ones those load. Inline styles stay allowed: the overlay
 * and scroll-lock code injects style elements that cannot carry a nonce.
 */
const contentSecurityPolicy = (nonce: string) =>
  [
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
    "frame-ancestors 'none'",
  ].join("; ");

/** The browser talks to this site only; the console's operations are passed on to the API, and nothing else is. */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/v1/operator/")) return NextResponse.rewrite(new URL(`${pathname}${search}`, apiOrigin()));
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()));
  // Next.js reads the nonce from the request's policy and puts it on every script it renders.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: ["/((?!_next/).*)"] };
