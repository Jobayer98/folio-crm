import type { NextConfig } from "next";

// Container images use the standalone server, built with NEXT_OUTPUT=standalone from the repository root. Local `next
// build` and `next start`, including the browser tests, keep the default output.
const standalone = process.env.NEXT_OUTPUT === "standalone";

// The script policy needs a fresh nonce per response, so `proxy.ts` sets it; these are the same for every answer.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

// The address of a shared quote or of a visitor's booking is what opens it: no other site hears of it and no search engine keeps it.
const secretAddressHeaders = [
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [
    { source: "/:path*", headers: securityHeaders },
    { source: "/q/:path*", headers: secretAddressHeaders },
    { source: "/book/manage/:path*", headers: secretAddressHeaders },
  ],
  // Workspace pages are shells whose data the browser fetches, so a recently shown one can be reused at once; the
  // data keeps its own freshness rules. Without this every revisit waits for the server behind a skeleton.
  // An upload to the API passes through `proxy.ts`, which otherwise cuts a body at 10 MB. Room for the largest file the
  // API can be set to take (90 MiB) and its form.
  experimental: { staleTimes: { dynamic: 30 }, proxyClientMaxBodySize: "95mb" },
  ...(standalone ? { output: "standalone", outputFileTracingRoot: `${process.cwd()}/../..` } : {}),
};

export default config;
