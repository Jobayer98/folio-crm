import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createApp } from "../dist/app.js";
import { servePortal } from "../dist/platform/public.js";
import { freePort } from "./free-port.mjs";
import { startStack, validateResponse } from "./stack.mjs";
import { startAdmin } from "./web-server.mjs";

const run = promisify(execFile);
const command = fileURLToPath(new URL("../dist/operator-console/super-admin-command.js", import.meta.url));
export const PASSWORD = "Correct horse 42";

/** An authenticator app of its own (RFC 6238), so that the tests do not check the code against itself. */
export function codeFor(secret, offset = 0) {
  const bits = [...secret].map((char) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(char).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const mac = createHmac("sha1", key).update(counter).digest();
  return String((mac.readUInt32BE(mac[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/**
 * The console over a disposable stack: its port, a browser-like client for it, the server command and fixtures. With
 * `{ web: true }` it also serves the built app at `adminOrigin`. `beforeApp` prepares the migrated database.
 */
export async function startConsole(t, database, { web = false, beforeApp, ...options } = {}) {
  const webPort = web ? await freePort() : 3003;
  const adminOrigin = `http://127.0.0.1:${webPort}`;
  process.env.ADMIN_ORIGIN = adminOrigin;
  process.env.SECRET_KEYS = [1, 2].map((version) => `${version}:${randomBytes(32).toString("base64")}`).join();
  process.env.SECRET_KEY_CURRENT = "1";
  const stack = await startStack(t, database, options);
  await beforeApp?.(stack);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  const port = await freePort();
  await servePortal(app, "127.0.0.1", port);
  stack.cleanup.push(() => app.close());
  if (web) stack.cleanup.push((await startAdmin(webPort, port)).close);
  const base = `http://127.0.0.1:${port}`;

  /** A browser of its own: it keeps the cookies it is given. */
  async function browser() {
    const jar = new Map();
    const keep = (res) => {
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const [name, value] = [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)];
        if (/expires=thu, 01 jan 1970/i.test(line)) jar.delete(name);
        else jar.set(name, value);
      }
    };
    const first = await fetch(`${base}/api/v1/operator/csrf`);
    keep(first);
    const csrf = (await first.json()).data.token;
    async function call(method, template, { path = template, body, headers = {}, contract = true } = {}) {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
      const res = await fetch(`${base}/api/v1/operator/${path}`, {
        method,
        headers: { Cookie: cookie, ...(method === "GET" ? {} : { "Content-Type": "application/json", Origin: adminOrigin, "X-CSRF-Token": csrf }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      keep(res);
      const text = await res.text();
      const type = res.headers.get("content-type") ?? "";
      const json = type.includes("json") ? JSON.parse(text) : type.startsWith("text/csv") ? text : null;
      if (contract) validateResponse(method, `/api/v1/operator/${template}`, res.status, json);
      return { status: res.status, body: json, code: json?.error?.code, headers: res.headers, text };
    }
    return { call, jar };
  }

  const { admin } = stack;
  /** Sessions and used codes make a second sign-in in the same half minute impossible; a test may wind the clock back. */
  const forgetCodes = () => admin.query("update operators set totp_last_step = null");
  const redisKeys = async (pattern) => (await stack.redisCommand("--scan", "--pattern", pattern)).stdout.split(/\r?\n/).filter(Boolean);
  const liftLimits = async () => {
    const keys = await redisKeys("operator:*");
    if (keys.length) await stack.redisCommand("del", ...keys);
  };
  const superAdmin = (name, env = {}) =>
    run(process.execPath, [command, name], { env: { ...process.env, ...env } }).then(
      ({ stdout, stderr }) => ({ code: 0, stdout, stderr, token: /#token=([A-Za-z0-9_-]{43})/.exec(stdout)?.[1] }),
      (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
    );

  /** Accepts an invitation and sets up the authenticator; returns the signed-in browser and the key. */
  async function accept(token, password = PASSWORD) {
    const client = await browser();
    assert.equal((await client.call("POST", "accept-invitation", { body: { token, password } })).body.data.step, "enrol");
    const { secret } = (await client.call("POST", "enrol")).body.data;
    const signedIn = await client.call("POST", "verify", { body: { code: codeFor(secret) } });
    assert.equal(signedIn.status, 200);
    return { ...client, secret, me: signedIn.body.data };
  }
  /** An active operator with a role, signed in. Built from the invitation on, by the console's own operations. */
  async function operator(role, name = `${role} person`) {
    const email = `${randomUUID().slice(0, 8)}@folio.test`;
    const { rows: [row] } = await admin.query("insert into operators (email, name, role_id) select $1, $2, id from operator_roles where name = $3 returning id", [email, name, role]);
    const token = randomUUID().replaceAll("-", "").padEnd(43, "x");
    await admin.query("insert into operator_tokens (operator_id, kind, token_hash, expires_at) values ($1, 'INVITE', encode(sha256($2::bytea), 'hex'), now() + interval '1 hour')", [row.id, token]);
    await liftLimits();
    return { ...(await accept(token)), id: row.id, email, name };
  }
  const entries = async (where = "true", params = []) => (await admin.query(`select * from operator_audit_logs where ${where} order by occurred_at, id`, params)).rows;
  return { ...stack, app, base, adminOrigin, browser, superAdmin, accept, operator, entries, forgetCodes, liftLimits };
}
