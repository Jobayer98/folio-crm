import { NextResponse, type NextRequest } from "next/server";

const development = process.env.NODE_ENV === "development";

/**
 * Only scripts carrying this response's nonce run, plus the ones those load. Inline styles stay allowed: the overlay
 * and scroll-lock code injects style elements that cannot carry a nonce.
 */
function contentSecurityPolicy(nonce: string) {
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
    "frame-ancestors 'none'",
  ].join("; ");
}

function page(request: NextRequest) {
  const policy = contentSecurityPolicy(btoa(crypto.randomUUID()));
  // Next.js reads the nonce from the request's policy and puts it on every script it renders.
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export function proxy(request: NextRequest) {
  if (!request.nextUrl.pathname.startsWith("/api/")) return page(request);
  const upstream = new URL("http://127.0.0.1");
  upstream.port = process.env.API_PORT ?? "3001";
  upstream.pathname = request.nextUrl.pathname;
  upstream.search = request.nextUrl.search;
  return NextResponse.rewrite(upstream);
}

export const config = {
  matcher: [
    // Pages. Build assets need no policy of their own.
    "/((?!api/|_next/).*)",
    "/api/v1/auth/csrf",
    "/api/v1/auth/register",
    "/api/v1/auth/verify",
    "/api/v1/auth/login",
    "/api/v1/auth/forgot-password",
    "/api/v1/auth/reset-password",
    "/api/v1/auth/refresh",
    "/api/v1/auth/logout",
    "/api/v1/auth/me",
    "/api/v1/workspaces",
    "/api/v1/workspaces/:path*",
    "/api/v1/oauth/:path*",
    "/api/v1/invitations/preview",
    "/api/v1/invitations/accept",
    "/api/v1/invitations/join",
  ],
};
