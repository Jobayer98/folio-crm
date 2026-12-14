// Shared setup for the checks: a throwaway static server and the Playwright already in the repo.
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const repo = fileURLToPath(new URL("../../../..", import.meta.url));
const pkg = readdirSync(join(repo, "node_modules/.pnpm")).find((d) => d.startsWith("playwright@"));
export const { chromium } = createRequire(import.meta.url)(join(repo, "node_modules/.pnpm", pkg, "node_modules/playwright"));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };

/** Serves the prototype on a free local port. */
export async function serve() {
  const server = createServer((request, response) => {
    const path = normalize(join(root, decodeURIComponent(new URL(request.url, "http://x").pathname)));
    try {
      if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error("outside");
      const body = readFileSync(path);
      response.writeHead(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": "no-store" });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Screenshots go to the system temp folder, not the repository. */
export function outputDir(name) {
  const dir = join(tmpdir(), "folio-platform-admin", name);
  mkdirSync(dir, { recursive: true });
  return dir;
}
