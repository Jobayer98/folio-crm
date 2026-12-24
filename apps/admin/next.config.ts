import type { NextConfig } from "next";

// Container images use the standalone server, built with NEXT_OUTPUT=standalone from the repository root.
const standalone = process.env.NEXT_OUTPUT === "standalone";

// The script policy needs a fresh nonce per response, so `proxy.ts` sets it; these are the same for every answer.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Links from emails carry a secret in the address, and no other site needs to know that this one exists.
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const config: NextConfig = {
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
  ...(standalone ? { output: "standalone", outputFileTracingRoot: `${process.cwd()}/../..` } : {}),
};

export default config;
