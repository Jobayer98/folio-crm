import type { NextConfig } from "next";

// Container images use the standalone server, built with NEXT_OUTPUT=standalone from the repository root. Local `next
// build` and `next start`, including the browser tests, keep the default output.
const standalone = process.env.NEXT_OUTPUT === "standalone";

const config: NextConfig = {
  poweredByHeader: false,
  // Workspace pages are shells whose data the browser fetches, so a recently shown one can be reused at once; the
  // data keeps its own freshness rules. Without this every revisit waits for the server behind a skeleton.
  experimental: { staleTimes: { dynamic: 30 } },
  ...(standalone ? { output: "standalone", outputFileTracingRoot: `${process.cwd()}/../..` } : {}),
};

export default config;
