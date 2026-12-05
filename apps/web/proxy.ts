import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const upstream = new URL("http://127.0.0.1");
  upstream.port = process.env.API_PORT ?? "3001";
  upstream.pathname = request.nextUrl.pathname;
  upstream.search = request.nextUrl.search;
  return NextResponse.rewrite(upstream);
}

export const config = {
  matcher: [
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
    "/api/v1/invitations/preview",
    "/api/v1/invitations/accept",
  ],
};
