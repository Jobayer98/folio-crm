import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createApp } from "../dist/app.js";
import { freePort } from "./free-port.mjs";

const docker = promisify(execFile);

test("public health probes follow dependency failure and recovery", async () => {
  const credentials = {
    PGDATABASE: "folio_probe_test", POSTGRES_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(), MIGRATION_PASSWORD: randomUUID(), REDIS_PASSWORD: randomUUID(),
  };
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const stack = await new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0" })
    .withDefaultWaitStrategy(Wait.forHealthCheck()).up();
  try {
    const postgres = stack.getContainer("postgres-1");
    const redis = stack.getContainer("redis-1");
    Object.assign(process.env, credentials, {
      PGHOST: postgres.getHost(), PGPORT: String(postgres.getMappedPort(5432)),
      REDIS_HOST: redis.getHost(), REDIS_PORT: String(redis.getMappedPort(6379)),
    });
    const app = await createApp();
    try {
      await app.listen(await freePort(), "127.0.0.1");
      const base = await app.getUrl();
      const probe = (path) => fetch(`${base}/api/v1/health/${path}`, { signal: AbortSignal.timeout(10000) });
      const healthy = async (path) => {
        const response = await probe(path);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("keep-alive"), "timeout=150");
        assert.deepEqual(await response.json(), { data: { status: "ok" } });
      };
      await healthy("ready");
      const invalid = await probe("live?verbose=1");
      assert.equal(invalid.status, 400);
      assert.equal((await invalid.json()).error.code, "INVALID_INPUT");
      assert.equal((await fetch(`${base}/api/v1/health/ready`, { method: "POST" })).status, 404);
      for (const service of [postgres, redis]) {
        await docker("docker", ["pause", service.getId()]);
        try {
          await healthy("live");
          const response = await probe("ready");
          assert.equal(response.status, 503);
          const { error } = await response.json();
          assert.match(error.requestId, /^[\da-f-]{36}$/);
          assert.deepEqual(error, {
            code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: error.requestId,
          });
        } finally {
          await docker("docker", ["unpause", service.getId()]);
        }
        await healthy("ready");
      }
    } finally {
      await app.close();
    }
  } finally {
    await stack.down({ removeVolumes: true });
  }
});
