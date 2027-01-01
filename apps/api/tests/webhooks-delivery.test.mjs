import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { createServer } from "node:https";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { WebhookDeliveries } from "../dist/integrations/webhook-deliveries.js";
import { ErasurePurgers, EventConsumer, Participants, PurgeParticipants, SafeHttp, SealedSecretHolders } from "../dist/platform/public.js";
import { selfSignedCertificate } from "./certificate.mjs";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  hooks: `${W}/webhooks`,
  hook: `${W}/webhooks/{webhookId}`,
  test: `${W}/webhooks/{webhookId}/test`,
  resume: `${W}/webhooks/{webhookId}/resume`,
  log: `${W}/webhooks/{webhookId}/deliveries`,
  deals: `${W}/deals`,
  move: `${W}/deals/{dealId}/move`,
};
const HOST = "hooks.example.test";
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const MINUTE = 60_000;

// TC-INT-013 with a real database, Redis and HTTPS receiver: who may manage webhooks, addresses refused when saving and
// when sending, the signature, each deal's order with two workers, the retry schedule and log, pause, notice and resume,
// the limit under a race, other workspaces, a new vault key, the purge and erasure. Covers AC-INT-028 to AC-INT-032.
test("TC-INT-013 webhooks are delivered to a real receiver", async (t) => {
  const { admin, appRole, user, workspace, count, redisCommand, cleanup } = await startStack(t, "folio_webhooks_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")},2:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";

  // The receiver keeps what it got and answers as `reply` says.
  const { certificate, key } = selfSignedCertificate(HOST);
  const received = [];
  let reply = () => ({ status: 200 });
  const receiver = createServer({ cert: certificate, key }, (req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const message = { path: req.url, method: req.method, headers: req.headers, text, body: JSON.parse(text) };
      received.push(message);
      const { status, headers = {} } = await reply(message);
      res.writeHead(status, headers).end();
    });
  });
  const port = await freePort();
  await new Promise((resolve) => receiver.listen(port, "127.0.0.1", resolve));
  cleanup.push(() => new Promise((resolve) => receiver.close(resolve)));

  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const consumer = app.get(EventConsumer);
  const sender = app.get(WebhookDeliveries);
  const participants = app.get(Participants);
  // Names lead where `dns` says; only the receiver's own address is let through the check for private ones.
  const dns = { [HOST]: "127.0.0.1", "inside.example.test": "10.1.2.3", "meta.example.test": "169.254.169.254" };
  const real = app.get(SafeHttp).overrides;
  app.get(SafeHttp).overrides = {
    ...real,
    ca: certificate,
    allowAnyPort: true,
    resolve: async (host) => {
      if (!dns[host]) throw new Error("ENOTFOUND");
      return [{ address: dns[host], family: 4 }];
    },
    denied: (address) => address !== "127.0.0.1",
  };

  const [owner, boss, manager, rep, stranger] = [await user("Olga Owner"), await user("Ada Admin"), await user("Mia Manager"), await user("Rae Rep"), await user("Sid Stranger")];
  const ws = await workspace("Hooks Co", [{ user: owner, role: "OWNER" }, { user: boss, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }]);
  const elsewhere = await workspace("Other Co", [{ user: stranger, role: "OWNER" }]);
  const at = (template, values = {}) => template.replace(/\{(\w+)\}/g, (_, name) => ({ workspaceId: ws.id, ...values })[name]);
  const create = (as, body, { workspaceId = ws.id, idempotency = randomUUID() } = {}) =>
    call("POST", T.hooks, { path: at(T.hooks, { workspaceId }), as, body, headers: { "Idempotency-Key": idempotency } });
  /** A webhook of its own path. The port is set in the database: an address with one can't be saved through the API. */
  const hookFor = async (events, { as = owner, workspaceId = ws.id } = {}) => {
    const path = `/in/${randomUUID()}`;
    const made = await create(as, { url: `https://${HOST}${path}`, events }, { workspaceId });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const { webhook, signingSecret } = made.body.data;
    await admin.query("update webhook_subscriptions set url = $2 where id = $1", [webhook.id, `https://${HOST}:${port}${path}`]);
    return { id: webhook.id, path, secret: signingSecret, workspaceId, got: () => received.filter((message) => message.path === path) };
  };
  const show = async (hook) => (await call("GET", T.hooks, { path: at(T.hooks), as: owner })).body.data.find(({ id }) => id === hook.id);
  const log = async (hook, query = "") => (await call("GET", T.log, { path: `${at(T.log, { webhookId: hook.id })}${query}`, as: owner })).body.data;
  const send = (hook) => sender.deliver({ workspaceId: hook.workspaceId, subscriptionId: hook.id });
  const remove = (hook) => call("DELETE", T.hook, { path: at(T.hook, { webhookId: hook.id }), as: owner });
  /** Runs the webhook handlers on what the outbox holds, as the worker does; `last` first when asked. */
  const collect = async ({ reverse = false, types = ["created", "stage-changed", "won", "lost"] } = {}) => {
    for (const type of reverse ? [...types].reverse() : types) {
      const handler = `integrations.webhook-deal-${type}`;
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by o.occurred_at ${reverse ? "desc" : "asc"}`,
        [`sales.deal-${type}`, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  /** Makes what waits for one webhook due now. */
  const due = (hook) => admin.query("update webhook_deliveries set next_attempt_at = now() where subscription_id = $1 and status = 'PENDING'", [hook.id]);

  const pipeline = (await call("POST", `${W}/pipelines`, { path: at(`${W}/pipelines`), as: owner, body: { name: "Sales", stages } })).body.data;
  const stage = (name) => pipeline.stages.find((one) => one.name === name).id;
  const person = await call("POST", `${W}/contacts`, { path: at(`${W}/contacts`), as: owner, body: { firstName: "Priya", lastName: "Shah", email: "priya@example.test", ownerMembershipId: ws.memberships[0] } });
  assert.equal(person.status, 201);
  const deal = async (title, as = owner, membership = ws.memberships[0]) => {
    const made = await call("POST", T.deals, {
      path: at(T.deals),
      as,
      body: { title, pipelineId: pipeline.id, stageId: stage("New"), amount: "100.00", ownerMembershipId: membership, contacts: [{ contactId: person.body.data.id, isPrimary: true }] },
    });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    return made.body.data;
  };
  const move = async ({ id, version }, to, more = {}) => {
    const moved = await call("POST", T.move, { path: at(T.move, { dealId: id }), as: owner, body: { targetStageId: stage(to), expectedVersion: version, ...more } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    return moved.body.data;
  };
  t.beforeEach(() => redisCommand("FLUSHDB"));

  await t.test("AC-INT-028 only Owners and Admins manage webhooks, and only known events are accepted", async () => {
    const body = { url: `https://${HOST}/in/roles`, events: ["deal.created"] };
    const hook = await hookFor(["deal.created"], { as: boss });
    for (const who of [manager, rep]) {
      assert.equal((await create(who, body)).status, 403);
      assert.equal((await call("GET", T.hooks, { path: at(T.hooks), as: who })).status, 403);
      const path = (template) => at(template, { webhookId: hook.id });
      assert.equal((await call("PATCH", T.hook, { path: path(T.hook), as: who, body: { expectedVersion: 1, events: ["deal.won"] } })).status, 403);
      assert.equal((await call("DELETE", T.hook, { path: path(T.hook), as: who })).status, 403);
      assert.equal((await call("POST", T.test, { path: path(T.test), as: who })).status, 403);
      assert.equal((await call("GET", T.log, { path: path(T.log), as: who })).status, 403);
    }
    assert.equal((await create(undefined, body)).status, 401);
    assert.equal((await create(stranger, body)).status, 404);
    for (const events of [[], ["deal.deleted"], ["deal.created", "deal.created"]]) assert.equal((await create(owner, { ...body, events })).status, 400);
    assert.equal((await create(owner, { events: body.events })).status, 400);
    assert.equal(await count("select count(*) from webhook_subscriptions where workspace_id = $1", [ws.id]), 1);
    assert.equal((await remove(hook)).status, 204);
  });

  await t.test("AC-INT-029 a private, unknown or plain address is refused when saved and when sent to", async () => {
    for (const url of ["http://hooks.example.test/a", "https://127.0.0.1/a", "https://[::1]/a", "https://localhost/a", "https://inside.example.test/a", "https://meta.example.test/latest", "https://nowhere.example.test/a", `https://${HOST}:8443/a`]) {
      const refused = await create(owner, { url, events: ["deal.created"] });
      assert.equal(refused.status, 400, url);
      assert.ok(refused.body.error.details?.url, `${url} names the field`);
    }
    const hook = await hookFor(["deal.created"]);
    const changed = await call("PATCH", T.hook, { path: at(T.hook, { webhookId: hook.id }), as: owner, body: { expectedVersion: 1, url: "https://inside.example.test/a" } });
    assert.equal(changed.status, 400);

    // The name led to a public address when it was saved and leads inside now.
    await deal("Rebinding");
    await collect();
    dns[HOST] = "10.0.0.7";
    try {
      await send(hook);
    } finally {
      dns[HOST] = "127.0.0.1";
    }
    assert.equal(hook.got().length, 0, "nothing was sent inside");
    assert.equal((await log(hook, "?status=FAILED"))[0].errorCode, "ADDRESS_DENIED");

    reply = () => ({ status: 302, headers: { Location: `https://${HOST}:${port}/secret` } });
    await due(hook);
    await send(hook);
    reply = () => ({ status: 200 });
    assert.deepEqual(hook.got().length, 1);
    assert.equal(received.some(({ path }) => path === "/secret"), false, "a redirect is not followed");
    assert.deepEqual((await log(hook, "?status=FAILED")).map(({ errorCode, statusCode }) => [errorCode, statusCode]), [["REDIRECTED", 302], ["ADDRESS_DENIED", null]]);
    await remove(hook);
  });

  await t.test("AC-INT-028 a booked meeting is sent without the visitor's notes, and only to its own workspace", async () => {
    const hook = await hookFor(["meeting.booked"]);
    const other = await hookFor(["meeting.booked"], { as: stranger, workspaceId: elsewhere.id });
    const { rows: [meeting] } = await admin.query(
      `insert into meetings (workspace_id, title, starts_at, ends_at, time_zone, notes, organizer_membership_id, contact_id)
       values ($1, 'Intro call', now() + interval '1 day', now() + interval '1 day 30 minutes', 'UTC', 'My number is secret', $2, $3) returning id, starts_at`,
      [ws.id, ws.memberships[0], person.body.data.id],
    );
    const { rows: [event] } = await admin.query(
      "insert into outbox_events (workspace_id, type, version, payload, actor_kind) values ($1, 'calendar.meeting-booked', 1, $2, 'SYSTEM') returning id",
      [ws.id, { meetingId: meeting.id, bookingPageId: randomUUID(), targetType: "contact", targetId: person.body.data.id }],
    );
    await consumer.consume({ eventId: event.id, handler: "integrations.webhook-meeting-booked", workspaceId: ws.id });
    await send(hook);
    await send(other);
    assert.equal(other.got().length, 0);
    assert.equal(hook.got().length, 1);
    const [{ body, text }] = hook.got();
    assert.equal(body.id, event.id);
    assert.equal(body.type, "meeting.booked");
    assert.equal(body.data.id, meeting.id);
    assert.equal(body.data.contactId, person.body.data.id);
    assert.equal(body.data.startsAt, meeting.starts_at.toISOString());
    assert.equal(text.includes("secret"), false);
    assert.equal((await log(hook))[0].status, "DELIVERED");
    await remove(hook);
    assert.equal((await call("DELETE", T.hook, { path: at(T.hook, { workspaceId: elsewhere.id, webhookId: other.id }), as: stranger })).status, 204);
  });

  await t.test("AC-INT-030 a delivery is signed with the secret that only its creation shows", async () => {
    const idempotency = randomUUID();
    const body = { url: `https://${HOST}/in/once`, events: ["deal.created"] };
    const first = await create(owner, body, { idempotency });
    const again = await create(owner, body, { idempotency });
    assert.match(first.body.data.signingSecret, /^whsec_[\w-]{43}$/);
    assert.equal(again.body.data.signingSecret, null);
    assert.equal(again.body.data.webhook.id, first.body.data.webhook.id);
    await remove({ id: first.body.data.webhook.id });

    const hook = await hookFor(["deal.created"]);
    const made = await deal("Signed deal");
    await collect();
    await send(hook);
    const [message] = hook.got();
    assert.equal(hook.got().length, 1);
    assert.equal(message.method, "POST");
    const [, seconds, signature] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(message.headers["folio-signature"]);
    assert.equal(signature, createHmac("sha256", hook.secret).update(`${seconds}.${message.text}`).digest("hex"));
    assert.ok(Math.abs(Date.now() / 1000 - Number(seconds)) < 60);
    assert.deepEqual(Object.keys(message.body), ["id", "type", "occurredAt", "data"]);
    assert.equal(message.body.type, "deal.created");
    assert.equal(message.body.data.id, made.id);
    assert.equal(message.body.data.title, "Signed deal");
    const listed = JSON.stringify((await call("GET", T.hooks, { path: at(T.hooks), as: owner })).body);
    assert.equal(listed.includes(hook.secret), false);
    const { rows } = await admin.query("select row_to_json(w)::text as stored from webhook_subscriptions w union all select row_to_json(a)::text from audit_logs a where a.entity_type = 'webhook'");
    assert.ok(rows.length > 1);
    for (const { stored } of rows) assert.equal(stored.includes(hook.secret), false, "never stored readable");

    // A test message is signed too, and shows in the log without a record.
    const tested = await call("POST", T.test, { path: at(T.test, { webhookId: hook.id }), as: owner });
    assert.deepEqual([tested.status, tested.body.data.delivered, tested.body.data.statusCode], [200, true, 200]);
    assert.equal(hook.got()[1].body.type, "webhook.test");
    assert.deepEqual((await log(hook)).map(({ event, record }) => [event, record?.name ?? null]), [["webhook.test", null], ["deal.created", "Signed deal"]]);
    await remove(hook);
  });

  await t.test("AC-INT-031 the changes of one deal arrive in order, once, with two workers and a late event", async () => {
    const hook = await hookFor(["deal.created", "deal.stage-changed", "deal.won"]);
    const moved = await move(await deal("Ordered"), "Proposal");
    await move(moved, "Won");
    const other = await deal("Beside it");

    // The newest event leaves the outbox first: it waits for those before it.
    await collect({ types: ["won"] });
    await send(hook);
    assert.equal(hook.got().length, 0, "the win waits for what came before it");
    await collect({ reverse: true });
    await due(hook);
    reply = () => new Promise((resolve) => setTimeout(resolve, 30, { status: 200 }));
    for (let round = 0; round < 10 && hook.got().length < 5; round += 1) {
      await Promise.all([send(hook), send(hook)]);
      await due(hook);
    }
    reply = () => ({ status: 200 });
    const sequence = (id) => hook.got().filter(({ body }) => body.data.id === id).map(({ body }) => body.type);
    const mine = sequence(moved.id);
    assert.equal(mine[0], "deal.created");
    assert.equal(mine.length, 4, "created, two moves and the win, none twice");
    const times = hook.got().filter(({ body }) => body.data.id === moved.id).map(({ body }) => Date.parse(body.occurredAt));
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
    assert.deepEqual(sequence(other.id), ["deal.created"]);
    assert.equal(new Set(hook.got().map(({ body }) => body.id)).size, hook.got().length);
    assert.equal(await count("select count(*) from webhook_deliveries where subscription_id = $1 and status = 'PENDING'", [hook.id]), 0);
    await remove(hook);
  });

  await t.test("AC-INT-031 AC-INT-032 a failing webhook retries on schedule, logs each attempt, pauses after a day and resumes", async () => {
    const hook = await hookFor(["deal.created", "deal.stage-changed"]);
    const made = await deal("Retried");
    await collect();
    reply = () => ({ status: 500 });
    const waits = [];
    for (let attempt = 1; attempt <= 6; attempt += 1) {
      await redisCommand("FLUSHDB");
      await due(hook);
      await send(hook);
      const { rows: [next] } = await admin.query("select attempt, next_attempt_at, failing_since from webhook_deliveries where subscription_id = $1 and status = 'PENDING'", [hook.id]);
      assert.equal(next.attempt, attempt + 1);
      waits.push(Math.round((next.next_attempt_at - Date.now()) / MINUTE));
    }
    assert.deepEqual(waits, [1, 5, 30, 120, 360, 720]);
    assert.equal(hook.got().length, 6);
    assert.equal(new Set(hook.got().map(({ body }) => body.id)).size, 1, "every attempt carries the same event ID");
    const failures = await log(hook, "?status=FAILED");
    assert.deepEqual(failures.map(({ attempt, statusCode, errorCode }) => [attempt, statusCode, errorCode]), [6, 5, 4, 3, 2, 1].map((attempt) => [attempt, 500, "REFUSED"]));
    assert.deepEqual([(await show(hook)).status, (await show(hook)).failureCount], ["ACTIVE", 6]);

    // A later change of the same deal waits behind the failing one.
    await move(made, "Proposal");
    await collect();
    await admin.query("update webhook_deliveries set failing_since = now() - interval '24 hours' where subscription_id = $1 and attempt = 7", [hook.id]);
    await redisCommand("FLUSHDB");
    await due(hook);
    await Promise.all([send(hook), send(hook)]);
    assert.equal(hook.got().length, 7);
    assert.equal(hook.got().some(({ body }) => body.type === "deal.stage-changed"), false);
    const paused = await show(hook);
    assert.equal(paused.status, "PAUSED");
    assert.ok(paused.pausedAt);

    const events = (await admin.query("select id, workspace_id from outbox_events where type = 'integrations.webhook-paused' and payload->>'webhookId' = $1", [hook.id])).rows;
    assert.equal(events.length, 1);
    for (let round = 0; round < 2; round += 1) await consumer.consume({ eventId: events[0].id, handler: "notifications.webhook-paused", workspaceId: ws.id });
    const { rows: told } = await admin.query("select recipient_membership_id as who from notifications where subject_id = $1", [hook.id]);
    assert.deepEqual(told.map(({ who }) => who).sort(), [ws.memberships[0], ws.memberships[1]].sort(), "the Owner and the Admin, once each");
    assert.equal(await count("select count(*) from audit_logs where action = 'webhook.paused' and entity_id = $1", [hook.id]), 1);

    // Paused: nothing is sent, and what happens meanwhile is kept.
    reply = () => ({ status: 200 });
    const meanwhile = await deal("While paused");
    await collect();
    await due(hook);
    await send(hook);
    assert.equal(hook.got().length, 7);

    const resume = (expectedVersion, as = owner) => call("POST", T.resume, { path: at(T.resume, { webhookId: hook.id }), as, body: { expectedVersion } });
    assert.equal((await resume(paused.version, rep)).status, 403);
    assert.equal((await resume(paused.version - 1)).body.error.code, "VERSION_CONFLICT");
    const both = await Promise.all([resume(paused.version), resume(paused.version)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await resume((await show(hook)).version)).body.error.code, "WEBHOOK_NOT_PAUSED");
    await redisCommand("FLUSHDB");
    await send(hook);
    assert.deepEqual(hook.got().slice(7).map(({ body }) => [body.type, body.data.id]), [["deal.created", made.id], ["deal.stage-changed", made.id], ["deal.created", meanwhile.id]], "from the oldest");
    assert.deepEqual([(await show(hook)).status, (await show(hook)).failureCount], ["ACTIVE", 0]);
    await remove(hook);
  });

  await t.test("AC-INT-032 the 50th failure in a row pauses, and a request to wait is not a failure", async () => {
    const hook = await hookFor(["deal.created"]);
    await deal("Fifty");
    await collect();
    reply = () => ({ status: 503, headers: { "Retry-After": "120" } });
    await admin.query("update webhook_subscriptions set failure_count = 48 where id = $1", [hook.id]);
    await send(hook);
    assert.equal((await show(hook)).failureCount, 49);
    await due(hook);
    await send(hook);
    assert.equal(hook.got().length, 1, "the receiver asked for two minutes");
    assert.equal((await show(hook)).failureCount, 49, "not sent, so not a failure");
    await redisCommand("FLUSHDB");
    reply = () => ({ status: 410 });
    await due(hook);
    await send(hook);
    reply = () => ({ status: 200 });
    assert.deepEqual([(await show(hook)).status, (await show(hook)).failureCount], ["PAUSED", 50]);
    await remove(hook);
  });

  await t.test("AC-INT-028 two requests for the last place get one webhook", async () => {
    const before = await count("select count(*) from webhook_subscriptions where workspace_id = $1", [ws.id]);
    for (let n = before; n < 9; n += 1) await hookFor(["deal.lost"]);
    const answers = await Promise.all(["x", "y", "z"].map((name) => create(owner, { url: `https://${HOST}/in/${name}`, events: ["deal.lost"] })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409, 409]);
    assert.equal(answers.find(({ status }) => status === 409).body.error.code, "WEBHOOK_LIMIT");
    assert.equal(await count("select count(*) from webhook_subscriptions where workspace_id = $1", [ws.id]), 10);
    await admin.query("delete from webhook_subscriptions where workspace_id = $1", [ws.id]);
  });

  await t.test("one workspace never sees, changes or receives another's", async () => {
    const mine = await hookFor(["deal.created"]);
    const theirs = await hookFor(["deal.created"], { as: stranger, workspaceId: elsewhere.id });
    await deal("Ours alone");
    await collect();
    await send(mine);
    await send(theirs);
    assert.deepEqual([mine.got().length, theirs.got().length], [1, 0]);
    for (const [method, template, body] of [["GET", T.log], ["POST", T.test], ["DELETE", T.hook], ["PATCH", T.hook, { expectedVersion: 1, events: ["deal.won"] }], ["POST", T.resume, { expectedVersion: 1 }]]) {
      assert.equal((await call(method, template, { path: at(template, { webhookId: theirs.id }), as: owner, body })).status, 404, `${method} ${template}`);
    }
    for (const table of ["webhook_subscriptions", "webhook_deliveries"]) {
      assert.equal((await appRole.query(`select count(*)::int as n from ${table}`)).rows[0].n, 0, `${table} without a workspace`);
      await appRole.query("begin");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      const { rows } = await appRole.query(`select distinct workspace_id from ${table}`);
      await appRole.query("rollback");
      assert.ok(rows.every((row) => row.workspace_id === elsewhere.id), table);
    }
    await remove(mine);
  });

  await t.test("a new vault key, the 30-day purge and erasure reach webhooks", async () => {
    const hook = await hookFor(["deal.created"]);
    await deal("Before the new key");
    await collect();
    // A process of the next release, which seals with the second key; the first one still reads both.
    process.env.SECRET_KEY_CURRENT = "2";
    const next = await createApp();
    cleanup.push(() => next.close());
    await next.init();
    const holder = next.get(Participants).find(SealedSecretHolders, "integrations.webhooks");
    const all = await count("select count(*) from webhook_subscriptions");
    assert.deepEqual(await holder.countByVersion(), { 1: all });
    assert.equal(await holder.rewrap(100, 2), all);
    assert.deepEqual(await holder.countByVersion(), { 2: all });
    await send(hook);
    const [message] = hook.got();
    const [, seconds, signature] = /^t=(\d+),v1=(\w+)$/.exec(message.headers["folio-signature"]);
    assert.equal(signature, createHmac("sha256", hook.secret).update(`${seconds}.${message.text}`).digest("hex"), "the receiver's secret still fits");

    const logged = await count("select count(*) from webhook_deliveries where subscription_id = $1", [hook.id]);
    const purge = participants.find(PurgeParticipants, "integrations.webhook-deliveries");
    assert.equal(await purge.purgeExpired(100), 0);
    await call("POST", T.test, { path: at(T.test, { webhookId: hook.id }), as: owner });
    await admin.query("update webhook_deliveries set created_at = now() - interval '31 days' where subscription_id = $1 and event = 'webhook.test'", [hook.id]);
    assert.equal(await purge.purgeExpired(100), 1);
    assert.equal(await count("select count(*) from webhook_deliveries where subscription_id = $1", [hook.id]), logged);

    const purger = participants.find(ErasurePurgers, "integrations.workspace");
    const db = drizzle(admin);
    for (let round = 0; round < 50; round += 1) if ((await db.transaction((tx) => purger.purge(tx, ws.id, 5))) === 0) break;
    for (const table of ["webhook_subscriptions", "webhook_deliveries"]) assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
    assert.equal(await count("select count(*) from webhook_subscriptions where workspace_id = $1", [elsewhere.id]), 1, "the other workspace keeps its own");
  });
});
