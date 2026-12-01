import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const env = { ...process.env, ...parseEnv(readFileSync(new URL("../.env.example", import.meta.url), "utf8")) };

// Run from the workspace root after building, with ports 3000 and 3001 free.
async function startServer(t, args, cwd, ready) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const closed = once(child, "close");
  let output = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => { output += chunk.toString(); });
  }
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  });
  const deadline = Date.now() + 30000;
  while (!ready.test(output)) {
    assert.ok(child.exitCode === null && Date.now() < deadline, output);
    await delay(100);
  }
}

test("web serves the Folio home page", async (t) => {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  await startServer(t, [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "3000"], "apps/web", /Ready in/i);
  const response = await fetch("http://127.0.0.1:3000");
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<h1>Folio CRM<\/h1>/);
});

test("API starts and rejects an unknown route", async (t) => {
  await startServer(t, ["dist/main.js"], "apps/api", /Nest application successfully started/);
  const response = await fetch("http://127.0.0.1:3001/unmapped");
  assert.equal(response.status, 404);
  assert.equal((await response.json()).statusCode, 404);
});

test("worker initializes its application context and exits cleanly", () => {
  execFileSync(process.execPath, ["dist/main.js"], { cwd: "apps/worker", env, timeout: 15000 });
});
