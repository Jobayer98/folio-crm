import type { NextConfig } from "next";

// Container images use the standalone server (deployment §2), built with NEXT_OUTPUT=standalone from the repository
// root. Local `next build` and `next start`, including the browser tests, keep the default output.
const standalone = process.env.NEXT_OUTPUT === "standalone";

const config: NextConfig = {
  poweredByHeader: false,
  ...(standalone ? { output: "standalone", outputFileTracingRoot: `${process.cwd()}/../..` } : {}),
};

export default config;
