import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { Controller, HttpCode, Inject, Injectable, Module, Post, Req } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { ApiModule, createApp } from "../dist/app.js";
import {
  Database,
  EventConsumer,
  InboundLedger,
  InboundRejected,
  InboundSources,
  Participants,
  PublicEndpoint,
  PublicTargets,
} from "../dist/platform/public.js";
import { startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const publicId = () => randomBytes(16).toString("base64url");
const sign = (secret, body) => createHmac("sha256", secret).update(body).digest("hex");

// A hook endpoint as an owner module would declare it, for this test only.
function hookFixture(state) {
  class TestHookController {
    constructor(ledger) {
      this.ledger = ledger;
    }
    async receive(req) {
      const target = req.publicTarget;
      const { deliveryId, duplicate } = await this.ledger.receive({
        workspaceId: target.workspaceId,
        source: "hook.test",
        targetId: target.id,
        externalId: req.headers["x-delivery-id"],
        body: req.rawBody,
      });
      state.acknowledged.push(deliveryId);
      return { data: { received: true, duplicate } };
    }
  }
  Reflect.decorate([Controller("hooks/test")], TestHookController);
  Reflect.decorate([Inject(InboundLedger)], TestHookController, undefined, 0);
  Reflect.defineMetadata("design:paramtypes", [InboundLedger], TestHookController);
  Req()(TestHookController.prototype, "receive", 0);
  const descriptor = Object.getOwnPropertyDescriptor(TestHookController.prototype, "receive");
  Reflect.decorate(
    [Post(":publicId"), HttpCode(202), PublicEndpoint({ name: "hook.test", maxBodyBytes: 1024, contentTypes: ["application/json"], perAddress: state.perAddress })],
    TestHookController.prototype,
    "receive",
    descriptor,
  );

  class TestProviderController {
    receive() {
      return { data: { received: true } };
    }
  }
  Reflect.decorate([Controller("hooks/test-provider")], TestProviderController);
  Reflect.decorate(
    [Post(":provider"), HttpCode(202), PublicEndpoint({ name: "hook.test", target: "provider", maxBodyBytes: 1024, contentTypes: ["application/json"], perTarget: 3 })],
    TestProviderController.prototype,
    "receive",
    Object.getOwnPropertyDescriptor(TestProviderController.prototype, "receive"),
  );

  class TestHookRegistrar {
    constructor(participants) {
      this.participants = participants;
    }
    onModuleInit() {
      this.participants.register(PublicTargets, {
        name: "hook.test",
        impl: {
          name: "hook.test",
          lookupProvider: (provider) => (provider === "known" ? { id: provider, workspaceId: null, active: true, secret: state.providerSecret } : null),
          lookup: async (tx, hash) => {
            // The lookup runs with the hashed ID as its only context, as an owner's policy needs.
            const { rows } = await tx.execute(sql`select current_setting('app.public_target_hash', true) as hash, current_setting('app.workspace_id', true) as ws`);
            state.lookups.push(rows[0]);
            return state.targets.get(hash) ?? null;
          },
          verify: (target, req, body) => {
            const given = Buffer.from(String(req.headers["x-signature"] ?? ""), "hex");
            const expected = Buffer.from(sign(target.secret, body), "hex");
            return given.length === expected.length && timingSafeEqual(given, expected);
          },
        },
      });
      this.participants.register(InboundSources, {
        name: "hook.test",
        impl: {
          source: "hook.test",
          retentionDays: 7,
          process: async (tx, delivery) => {
            state.processed.push(delivery.id);
            await tx.execute(sql`select 1`);
            if (state.reject) throw new InboundRejected("BAD_PAYLOAD");
            if (state.fail) throw new Error("provider down");
          },
        },
      });
    }
  }
  Reflect.decorate([Injectable()], TestHookRegistrar);
  Reflect.decorate([Inject(Participants)], TestHookRegistrar, undefined, 0);
  Reflect.defineMetadata("design:paramtypes", [Participants], TestHookRegistrar);

  class TestModule {}
  Reflect.decorate([Module({ imports: [ApiModule], controllers: [TestHookController, TestProviderController], providers: [TestHookRegistrar] })], TestModule);
  return TestModule;
}

/** A raw HTTP call, so the test controls headers, body size and sees exactly what comes back. */
function send(base, path, { body = "{}", headers = {}, chunks } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, base);
    const req = httpRequest(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      const parts = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() }));
    });
    req.on("error", (error) => (error.code === "ECONNRESET" || error.code === "EPIPE" ? resolve({ status: "reset" }) : reject(error)));
    if (chunks) {
      for (const chunk of chunks) req.write(chunk);
      req.end();
    } else req.end(body);
  });
}

test("TC-PLT-018 and TC-PLT-019 public endpoints and the inbound ledger", async (t) => {
  const { admin, user, workspace, cleanup, redisCommand } = await startStack(t, "folio_inbound_test");
  const state = { targets: new Map(), lookups: [], processed: [], acknowledged: [], perAddress: 40, providerSecret: randomBytes(32).toString("hex") };
  const app = await createApp(hookFixture(state));
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const database = app.get(Database);
  const ledger = app.get(InboundLedger);
  const consumer = app.get(EventConsumer);
  const owner = await user("Ida Inbound");
  const ws = await workspace("Inbound Co", [{ user: owner, role: "OWNER" }]);
  const other = await workspace("Other Co", [{ user: owner, role: "OWNER" }]);
  const add = (active = true, workspaceId = ws.id) => {
    const id = publicId();
    const target = { id: randomUUID(), workspaceId, active, secret: randomBytes(32).toString("hex") };
    state.targets.set(createHash("sha256").update(id).digest("hex"), target);
    return { publicId: id, ...target };
  };
  const live = add();
  const signed = (target, body, extra = {}) => ({ body, headers: { "X-Signature": sign(target.secret, body), ...extra } });
  const rows = async (where = "true", params = []) => (await admin.query(`select * from inbound_deliveries where ${where} order by received_at`, params)).rows;

  await t.test("AC-PLT-047 unknown, inactive and badly signed targets get one identical answer; no cookies", async () => {
    const inactive = add(false);
    const body = JSON.stringify({ hello: "world" });
    const answers = [
      await send(base, `/hooks/test/${publicId()}`, signed(live, body)), // unknown
      await send(base, `/hooks/test/${inactive.publicId}`, signed(inactive, body)), // inactive
      await send(base, `/hooks/test/${live.publicId}`, { body, headers: { "X-Signature": sign("wrong", body) } }), // bad signature
      await send(base, "/hooks/test/not-a-public-id", signed(live, body)), // malformed
    ];
    const strip = (text) => text.replace(/"requestId":"[^"]+"/, '"requestId":"-"');
    for (const answer of answers) {
      assert.equal(answer.status, 404);
      assert.equal(strip(answer.text), strip(answers[0].text));
      assert.equal(answer.headers["set-cookie"], undefined);
      assert.equal(answer.headers["content-length"], answers[0].headers["content-length"]);
    }
    assert.ok(!answers[0].text.includes(ws.id));
    // A request carrying a session cookie is treated exactly the same.
    const withCookie = await send(base, `/hooks/test/${publicId()}`, { ...signed(live, body), headers: { ...signed(live, body).headers, Cookie: owner.cookie } });
    assert.equal(strip(withCookie.text), strip(answers[0].text));
    assert.equal((await rows()).length, 0);
    // The lookup ran with the hashed ID as its only context.
    assert.ok(state.lookups.every((row) => /^[0-9a-f]{64}$/.test(row.hash) && !row.ws));
  });

  await t.test("AC-PLT-046 the body cap answers 413 and stops reading; other content types 415", async () => {
    const big = JSON.stringify({ x: "y".repeat(2000) });
    const declared = await send(base, `/hooks/test/${live.publicId}`, signed(live, big));
    assert.equal(declared.status, 413);
    assert.equal(declared.headers.connection, "close");
    // A chunked body without a length is cut off once it passes the cap.
    const streamed = await send(base, `/hooks/test/${live.publicId}`, { chunks: ["{", "\"x\":\"", "y".repeat(600), "y".repeat(600), "\"}"], headers: { "Transfer-Encoding": "chunked", "X-Signature": "00" } });
    assert.ok(streamed.status === 413 || streamed.status === "reset", String(streamed.status));
    const form = await send(base, `/hooks/test/${live.publicId}`, { body: "a=1", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    assert.equal(form.status, 415);
    assert.equal((await rows()).length, 0);
  });

  await t.test("AC-PLT-048, AC-PLT-049 a delivery is committed before the acknowledgement, and stored once", async () => {
    const body = JSON.stringify({ lead: "Ada" });
    const options = signed(live, body, { "X-Delivery-Id": "evt-1" });
    const answers = await Promise.all([send(base, `/hooks/test/${live.publicId}`, options), send(base, `/hooks/test/${live.publicId}`, options), send(base, `/hooks/test/${live.publicId}`, options)]);
    assert.deepEqual(answers.map((a) => a.status), [202, 202, 202]);
    assert.equal(answers.filter((a) => JSON.parse(a.text).data.duplicate === false).length, 1);
    const stored = await rows("external_id = 'evt-1'");
    assert.equal(stored.length, 1);
    assert.deepEqual([stored[0].workspace_id, stored[0].source, stored[0].target_id, stored[0].status, stored[0].payload.toString()], [ws.id, "hook.test", live.id, "RECEIVED", body]);
    const events = (await admin.query("select id, workspace_id, payload from outbox_events where type = 'platform.inbound-received'")).rows;
    assert.equal(events.length, 1);
    assert.deepEqual(events[0].payload, { deliveryId: stored[0].id, source: "hook.test" });
    // Without a delivery ID the body's hash identifies it.
    await send(base, `/hooks/test/${live.publicId}`, signed(live, "{\"n\":1}"));
    await send(base, `/hooks/test/${live.publicId}`, signed(live, "{\"n\":1}"));
    assert.equal((await rows("external_id = $1", [createHash("sha256").update("{\"n\":1}").digest("hex")])).length, 1);

    // Processed once, even when the job runs twice.
    const job = { eventId: events[0].id, handler: "platform.inbound-process", workspaceId: ws.id };
    await consumer.consume(job);
    await consumer.consume(job);
    assert.equal(state.processed.filter((id) => id === stored[0].id).length, 1);
    const [done] = await rows("id = $1", [stored[0].id]);
    assert.deepEqual([done.status, done.attempts, done.error_code !== null], ["PROCESSED", 1, false]);
  });

  await t.test("AC-PLT-049 with the database down the sender gets 503 and nothing is acknowledged", async () => {
    await admin.query("revoke insert on inbound_deliveries from folio_app");
    try {
      const body = JSON.stringify({ lead: "Down" });
      const before = state.acknowledged.length;
      const answer = await send(base, `/hooks/test/${live.publicId}`, signed(live, body, { "X-Delivery-Id": "evt-down" }));
      assert.equal(answer.status, 503);
      assert.equal(state.acknowledged.length, before);
    } finally {
      await admin.query("grant insert on inbound_deliveries to folio_app");
    }
    assert.equal((await rows("external_id = 'evt-down'")).length, 0);
  });

  await t.test("rejected and failed processing are recorded; a rejection undoes the processor's work", async () => {
    state.reject = true;
    const body = JSON.stringify({ bad: true });
    await send(base, `/hooks/test/${live.publicId}`, signed(live, body, { "X-Delivery-Id": "evt-bad" }));
    const [row] = await rows("external_id = 'evt-bad'");
    const [event] = (await admin.query("select id from outbox_events where payload->>'deliveryId' = $1", [row.id])).rows;
    await consumer.consume({ eventId: event.id, handler: "platform.inbound-process", workspaceId: ws.id });
    state.reject = false;
    assert.deepEqual((await rows("id = $1", [row.id])).map((r) => [r.status, r.error_code]), [["REJECTED", "BAD_PAYLOAD"]]);

    state.fail = true;
    await send(base, `/hooks/test/${live.publicId}`, signed(live, JSON.stringify({ n: 2 }), { "X-Delivery-Id": "evt-fail" }));
    const [failing] = await rows("external_id = 'evt-fail'");
    const [failEvent] = (await admin.query("select id from outbox_events where payload->>'deliveryId' = $1", [failing.id])).rows;
    const job = { eventId: failEvent.id, handler: "platform.inbound-process", workspaceId: ws.id };
    await assert.rejects(consumer.consume(job));
    assert.equal((await rows("id = $1", [failing.id]))[0].status, "RECEIVED");
    await consumer.recordFailure(job, 5, new Error("provider down"));
    state.fail = false;
    assert.deepEqual((await rows("id = $1", [failing.id])).map((r) => [r.status, r.error_code]), [["FAILED", "PROCESSING_FAILED"]]);
  });

  await t.test("AC-PLT-050 an unresolved delivery is visible only to its own ID, then only to its workspace", async () => {
    const { deliveryId } = await ledger.receive({ workspaceId: null, source: "hook.test", targetId: null, externalId: "app-1", body: Buffer.from("{}") });
    assert.ok(deliveryId);
    const again = await ledger.receive({ workspaceId: null, source: "hook.test", targetId: null, externalId: "app-1", body: Buffer.from("{}") });
    assert.equal(again.duplicate, true);
    const see = (context) => database.run(context, async (tx) => (await tx.execute(sql`select id from inbound_deliveries where id = ${deliveryId}`)).rows.length);
    assert.equal(await see({ workspaceId: ws.id }), 0);
    assert.equal(await see({ systemJob: "inbound-intake" }), 0, "intake writes, never reads back");
    assert.equal(await see({ inboundDeliveryId: randomUUID() }), 0);
    assert.equal(await see({ inboundDeliveryId: deliveryId }), 1);
    // Settings never combine.
    await assert.rejects(see({ inboundDeliveryId: deliveryId, workspaceId: ws.id }), /without other context/);
    assert.equal(await ledger.resolve(deliveryId, ws.id), true);
    assert.equal(await ledger.resolve(deliveryId, other.id), false, "resolved once");
    assert.equal(await see({ inboundDeliveryId: deliveryId }), 0);
    assert.equal(await see({ workspaceId: ws.id }), 1);
    assert.equal(await see({ workspaceId: other.id }), 0);
    // The application can neither delete rows nor write another workspace's.
    const deleted = await database.run({ workspaceId: ws.id }, (tx) => tx.execute(sql`delete from inbound_deliveries where id = ${deliveryId}`));
    assert.equal(deleted.rowCount, 0, "only the purge and erasure delete");
    assert.equal(await see({ workspaceId: ws.id }), 1);
    await assert.rejects(
      database.run({ workspaceId: ws.id }, (tx) => tx.execute(sql`insert into inbound_deliveries (workspace_id, source, external_id, payload_expires_at) values (${other.id}, 'hook.test', 'x', now())`)),
    );
  });

  await t.test("retention: payloads expire, rows go after 30 days", async () => {
    const [row] = await rows("external_id = 'evt-1'");
    await admin.query("update inbound_deliveries set payload_expires_at = now() - interval '1 day' where id = $1", [row.id]);
    const old = (await admin.query("select id from inbound_deliveries where external_id = 'evt-bad'")).rows[0].id;
    await admin.query("update inbound_deliveries set received_at = now() - interval '31 days' where id = $1", [old]);
    const { Purges } = await import("../dist/platform/public.js");
    await app.get(Purges).run();
    assert.equal((await rows("id = $1", [row.id]))[0].payload, null);
    assert.equal((await rows("id = $1", [old])).length, 0);
  });

  await t.test("a provider's shared limit counts its own requests only, and an unknown provider's body is not read", async () => {
    await redisCommand("FLUSHALL");
    const known = { secret: state.providerSecret };
    for (let i = 0; i < 5; i += 1) assert.equal((await send(base, "/hooks/test-provider/known", { body: "{}", headers: { "X-Signature": "00" } })).status, 404);
    const answers = [];
    for (let i = 0; i < 4; i += 1) answers.push((await send(base, "/hooks/test-provider/known", signed(known, "{}"))).status);
    assert.deepEqual(answers, [202, 202, 202, 429], "forged requests used none of it");
    // Past the cap, yet 404 and not 413: nobody looked at the body.
    const big = await send(base, "/hooks/test-provider/unknown", { body: JSON.stringify({ x: "y".repeat(5000) }) });
    assert.ok(big.status === 404 || big.status === "reset", String(big.status));
  });

  await t.test("a workspace that waits for its erasure takes nothing in, until that is called off", async () => {
    await redisCommand("FLUSHALL");
    const body = JSON.stringify({ held: true });
    const options = signed(live, body, { "X-Delivery-Id": "evt-held" });
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    assert.equal((await send(base, `/hooks/test/${live.publicId}`, options)).status, 404);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    assert.equal((await send(base, `/hooks/test/${live.publicId}`, options)).status, 202);
    assert.equal((await rows("external_id = 'evt-held'")).length, 1);
  });

  await t.test("AC-PLT-046 the address limit answers before the body is read", async () => {
    await redisCommand("FLUSHALL");
    const answers = [];
    for (let i = 0; i < 41; i += 1) answers.push(await send(base, `/hooks/test/${publicId()}`, { body: "{}" }));
    assert.equal(answers.at(-1).status, 429);
    // Even a body past the cap now gets 429, not 413: the limit comes first.
    const big = await send(base, `/hooks/test/${live.publicId}`, { body: JSON.stringify({ x: "y".repeat(5000) }) });
    assert.equal(big.status, 429);
  });
});
