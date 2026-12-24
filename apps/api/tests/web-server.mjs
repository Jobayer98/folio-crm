import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Starts the built web app (`next start`) on a free port, proxying API calls to `apiPort`. */
export async function startWeb(apiPort) {
  const require = createRequire(new URL("../../web/package.json", import.meta.url));
  const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(await freePort())], {
    cwd: `${root}/apps/web`,
    env: { ...process.env, NODE_ENV: "production", API_PORT: apiPort },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const closed = once(child, "close");
  let output = "";
  let origin;
  const timeout = setTimeout(() => child.kill(), 30000);
  try {
    for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
      output += chunk.toString();
      if (/Ready in/i.test(output)) {
        origin = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
        break;
      }
    }
    assert.ok(origin, "Web failed to start");
    return {
      origin,
      close: async () => {
        child.kill();
        await closed;
      },
    };
  } catch (error) {
    child.kill();
    await closed;
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
