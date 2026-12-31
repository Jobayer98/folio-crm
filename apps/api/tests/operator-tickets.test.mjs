import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { Notices } from "../dist/operator-console/notices.js";
import { ErasurePurgers, OutboxRelay, Participants } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { client, reactivate, suspend } from "./stack.mjs";

const REQUESTS = "/api/v1/workspaces/{workspaceId}/support-requests";
const HOUR = 3_600_000;
const text = { category: "PROBLEM", subject: "Quote PDF shows the old address", message: "We moved.\n\nThe PDF still has the old street." };

// TC-OPS-017, support tickets: what members ask, what staff answers, and who sees which part.
test("TC-OPS-017 support tickets", async (t) => {
  process.env.BILLING_ENABLED = "true";
  process.env.WORKER_HEALTH_PORT = "0";
  t.after(() => delete process.env.BILLING_ENABLED);
  const { app, admin, appRole, count, mail, cleanup, operator, entries, user, workspace, liftLimits, redisCommand } = await startConsole(t, "folio_operator_tickets_test", {
    mail: true,
    beforeApp: ({ admin }) => sellPlan(admin, { code: "starter", name: "Starter", price: 1500, isDefault: true }),
  });
  const worker = await startWorker({ relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const relay = worker.get(OutboxRelay);
  const crm = await client(await app.getUrl());
  const devon = await operator("Support Admin", "Devon Blake");
  const sam = await operator("Support Admin", "Sam Ortiz");
  const viewer = await operator("Read-only Admin");
  const writer = await operator("Read-only Admin", "Wim Writer");
  await admin.query("with r as (insert into operator_roles (name, description, permissions) values ('Writer', 'Emails and businesses', '{content.view,businesses.view}') returning id) update operators set role_id = (select id from r) where id = $1", [writer.id]);
  const [ann, adam, bob, cleo, eve, dan] = [await user("Ann Owner"), await user("Adam Admin"), await user("Bob Rep"), await user("Cleo Rep"), await user("Eve Both"), await user("Dan Gone")];
  const north = await workspace("Northwind", [
    { user: ann, role: "OWNER" }, { user: adam, role: "ADMIN" }, { user: bob, role: "REP" }, { user: cleo, role: "MANAGER" }, { user: eve, role: "REP" }, { user: dan, role: "REP", status: "DEACTIVATED" },
  ]);
  const south = await workspace("Southwind", [{ user: eve, role: "OWNER" }]);
  for (const { id } of [north, south]) await subscribeTo(admin, id, "starter", "ACTIVE", { period: new Date(Date.now() + 500 * HOUR) });

  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code, field) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    if (field) assert.ok(res.body.error.details?.[field], `${field} is named: ${JSON.stringify(res.body)}`);
  };
  const liftMembers = async () => {
    const keys = (await redisCommand("--scan", "--pattern", "*support*")).stdout.split(/\r?\n/).filter(Boolean);
    if (keys.length) await redisCommand("del", ...keys);
  };
  const my = async (who, method, { ws = north, id, rest = "", query = "", body, keep = false } = {}) => {
    if (!keep) await liftMembers();
    return crm(method, `${REQUESTS}${id ? "/{supportRequestId}" : ""}${rest}`, { path: `${REQUESTS.replace("{workspaceId}", ws.id)}${id ? `/${id}` : ""}${rest}${query}`, as: who, body });
  };
  const ask = async (who, fields = {}, ws = north) => good(await my(who, "POST", { ws, body: { ...text, ...fields } }), 201);
  const answerBack = (who, id, message, ws = north) => my(who, "POST", { ws, id, rest: "/messages", body: { message } });
  const solve = (who, id, ws = north) => my(who, "POST", { ws, id, rest: "/solve" });
  const mine = async (who, id, ws = north) => good(await my(who, "GET", { ws, id }));
  const staff = async (who, method, id, rest = "", body = undefined) => {
    await liftLimits();
    return who.call(method, `tickets/{ticketId}${rest}`, { path: `tickets/${id}${rest}`, body });
  };
  const ticket = async (id) => good(await staff(viewer, "GET", id));
  const reply = (who, id, message) => staff(who, "POST", id, "/replies", { message });
  const note = (who, id, message) => staff(who, "POST", id, "/notes", { message });
  const update = async (who, id, fields) => staff(who, "PATCH", id, "", { version: (await ticket(id)).version, ...fields });
  const until = async (what, check, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) assert.fail(`Never happened: ${what}`);
      await delay(50);
    }
  };
  /** Sends what waits and returns once every answer so far was dealt with. */
  const deliver = async () => {
    await relay.relayOnce();
    const due = await count("select count(*) from outbox_events where type = 'operator-console.ticket-replied'");
    await until("every answer is dealt with", async () => (await count("select count(*) from processed_events where handler = 'operator.support-answer-email'")) === due);
  };
  const clear = () => admin.query("with m as (delete from support_messages returning 1) select count(*) from m").then(() => admin.query("delete from support_requests"));

  await t.test("AC-OPS-087 a request and an answer need every field, within its limits", async () => {
    for (const [fields, field] of [
      [{ category: undefined }, "category"], [{ category: "SALES" }, "category"],
      [{ subject: undefined }, "subject"], [{ subject: "  " }, "subject"], [{ subject: "x".repeat(121) }, "subject"], [{ subject: "a\nb" }, "subject"], [{ subject: "a\u0000b" }, "subject"],
      [{ message: undefined }, "message"], [{ message: " \n\t " }, "message"], [{ message: "x".repeat(2001) }, "message"], [{ message: "a\u0007b" }, "message"], [{ message: "\ud800" }, "message"],
    ]) refused(await my(ann, "POST", { body: { ...text, ...fields } }), 400, "INVALID_INPUT", field);
    refused(await my(ann, "POST", { body: {} }), 400, "INVALID_INPUT");
    refused(await my(ann, "POST", { body: { ...text, priority: "URGENT" } }), 400, "INVALID_INPUT");
    assert.equal(await count("select count(*) from support_requests"), 0);

    const longest = await ask(ann, { subject: "s".repeat(120), message: `  ${"x".repeat(999)}\r\n${"y".repeat(1000)}  ` });
    assert.equal(longest.messages[0].text, `${"x".repeat(999)}\n${"y".repeat(1000)}`, "trimmed, and a line break is one character");
    for (const message of ["", " ", "x".repeat(2001), undefined]) {
      refused(await answerBack(ann, longest.id, message), 400, "INVALID_INPUT", "message");
      refused(await reply(devon, longest.id, message), 400, "INVALID_INPUT", "message");
      refused(await note(devon, longest.id, message), 400, "INVALID_INPUT", "message");
    }
    const markup = "<script>alert(1)</script> {{action.url}} 🙂";
    const strange = await ask(ann, { subject: "<b>Bold</b>", message: markup });
    assert.deepEqual([strange.subject, strange.messages[0].text], ["<b>Bold</b>", markup], "text stays text");
    assert.equal(Number(strange.number.slice(3)), Number(longest.number.slice(3)) + 1);
    await clear();
  });

  await t.test("AC-OPS-087 a person can ask ten times an hour and answer sixty times", async () => {
    await liftMembers();
    for (let n = 0; n < 10; n += 1) good(await my(bob, "POST", { body: text, keep: true }), 201);
    const eleventh = await my(bob, "POST", { body: text, keep: true });
    refused(eleventh, 429, "RATE_LIMITED");
    assert.ok(Number(eleventh.headers.get("retry-after")) > 0);
    good(await my(ann, "POST", { body: text, keep: true }), 201);
    const { data: [{ id }] } = (await my(bob, "GET")).body;
    await liftMembers();
    for (let n = 0; n < 60; n += 1) good(await my(bob, "POST", { id, rest: "/messages", body: { message: `More ${n}` }, keep: true }));
    refused(await my(bob, "POST", { id, rest: "/messages", body: { message: "Too much" }, keep: true }), 429, "RATE_LIMITED");
    assert.equal(await count("select count(*) from support_requests"), 11);
    await clear();
  });

  await t.test("AC-OPS-084 members see their own requests, Owners and Admins all of the workspace", async () => {
    const ofBob = await ask(bob, { subject: "Bob asks" });
    await ask(cleo, { subject: "Cleo asks" });
    const ofEve = await ask(eve, { subject: "South asks" }, south);
    const list = async (who, ws = north) => good(await my(who, "GET", { ws })).map(({ subject }) => subject);
    assert.deepEqual(await list(bob), ["Bob asks"]);
    assert.deepEqual(await list(cleo), ["Cleo asks"], "a Manager is not an administrator of the workspace");
    assert.deepEqual(await list(ann), ["Cleo asks", "Bob asks"]);
    assert.deepEqual(await list(adam), ["Cleo asks", "Bob asks"]);
    assert.deepEqual(await list(eve), [], "her request belongs to the other workspace");
    assert.deepEqual(await list(eve, south), ["South asks"]);

    assert.deepEqual([ofBob.state, ofBob.requesterName, ofBob.lastMessageFrom, ofBob.messages[0].from, ofBob.messages[0].authorName], ["WAITING", "Bob Rep", "YOU", "YOU", "Bob Rep"]);
    const seen = await mine(ann, ofBob.id);
    assert.deepEqual([seen.messages[0].from, seen.messages[0].authorName, seen.lastMessageBy], ["MEMBER", "Bob Rep", "Bob Rep"]);
    for (const [who, id, ws] of [[cleo, ofBob.id, north], [ann, ofEve.id, north], [eve, ofEve.id, north], [ann, randomUUID(), north]]) {
      refused(await my(who, "GET", { id, ws }), 404, "NOT_FOUND");
      refused(await answerBack(who, id, "Mine now", ws), 404, "NOT_FOUND");
      refused(await solve(who, id, ws), 404, "NOT_FOUND");
    }
    for (const who of [ann, dan]) refused(await my(who, "GET", { ws: who === ann ? south : north }), 404, "NOT_FOUND");
    refused(await my(undefined, "GET"), 401, "UNAUTHORIZED");
    refused(await my(undefined, "POST", { body: text }), 401, "UNAUTHORIZED");
    assert.equal((await my(ann, "GET", { id: "nonsense" })).status, 400);
    good(await answerBack(ann, ofBob.id, "I add something for Bob."));
    assert.deepEqual((await mine(bob, ofBob.id)).messages.map(({ from, authorName }) => [from, authorName]), [["YOU", "Bob Rep"], ["MEMBER", "Ann Owner"]]);
    await clear();
  });

  await t.test("the list of requests comes in pages, the latest message first", async () => {
    const made = [];
    for (const subject of ["One", "Two", "Three", "Four", "Five"]) made.push(await ask(bob, { subject }));
    good(await answerBack(bob, made[0].id, "Still waiting"));
    // The same moment for several: the page must not lose or repeat one.
    await admin.query("update support_requests set last_message_at = (select min(last_message_at) from support_requests) where subject <> 'One'");
    const seen = [];
    let cursor = "";
    do {
      const { body } = await my(bob, "GET", { query: `?limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}` });
      seen.push(...body.data.map(({ subject }) => subject));
      cursor = body.nextCursor;
    } while (cursor);
    assert.equal(seen[0], "One");
    assert.deepEqual([...seen].sort(), ["Five", "Four", "One", "Three", "Two"]);
    const { body: { nextCursor } } = await my(bob, "GET", { query: "?limit=1" });
    for (const query of ["?limit=0", "?limit=101", "?cursor=", "?cursor=abc", "?page=2", `?cursor=${encodeURIComponent(nextCursor)}x`]) assert.equal((await my(bob, "GET", { query })).status, 400, query);
    assert.equal((await my(ann, "GET", { query: `?cursor=${encodeURIComponent(nextCursor)}` })).status, 400, "another reader's position");
    await clear();
  });

  await t.test("AC-OPS-085 an answer reaches the member once by email and on the page, and theirs opens the ticket again", async () => {
    const it = await ask(bob);
    const before = await ticket(it.id);
    assert.deepEqual([before.status, before.priority, before.assignee, before.requester.email, before.business.name, before.business.planName], ["OPEN", "NORMAL", null, bob.email, "Northwind", "Starter"]);
    const answered = good(await reply(devon, it.id, "Create a new version.\nThen it is right.\n\nBye <b>Bob</b> {{agent.name}}"));
    assert.deepEqual([answered.status, answered.assignee], ["PENDING", { id: devon.id, name: "Devon Blake" }], "who answers has the ticket");
    await Promise.all([relay.relayOnce(), relay.relayOnce()]);
    await deliver();
    const [email, ...more] = await mail.messages(bob.email);
    assert.equal(more.length, 0, "exactly one email");
    assert.equal(email.Subject, `Re: Quote PDF shows the old address (${it.number})`);
    assert.match(email.Text.replaceAll("\r\n", "\n"), /Devon from Folio answered[\s\S]*Create a new version\.\nThen it is right\.\n\nBye <b>Bob<\/b> \{\{agent\.name\}\}/);
    assert.ok(email.Text.includes(`/w/${north.id}/support/${it.id}`), email.Text);
    assert.ok(!email.HTML.includes("<b>Bob</b>"), "markup in an answer is text");
    assert.ok(!JSON.stringify([email.Text, email.HTML, email.From]).includes("Blake"), "first names only");

    const seen = await mine(bob, it.id);
    assert.deepEqual([seen.state, seen.lastMessageFrom, seen.lastMessageBy], ["ANSWERED", "SUPPORT", "Devon"]);
    assert.deepEqual(Object.keys(seen.messages[1]).sort(), ["authorName", "createdAt", "from", "id", "text"]);

    good(await answerBack(bob, it.id, "It still shows the old one."));
    assert.deepEqual([(await ticket(it.id)).status, (await mine(bob, it.id)).state], ["OPEN", "WAITING"]);
    assert.equal((await ticket(it.id)).assignee.name, "Devon Blake", "it stays with who has it");
    good(await reply(sam, it.id, "Let me look."));
    assert.equal((await ticket(it.id)).assignee.name, "Devon Blake", "a colleague's answer does not take it");
    for (const status of ["ON_HOLD", "SOLVED", "CLOSED"]) {
      good(await update(devon, it.id, { status }));
      assert.equal((await mine(bob, it.id)).state, status === "ON_HOLD" ? "WAITING" : "SOLVED");
      good(await answerBack(bob, it.id, `Again after ${status}`));
      assert.equal((await ticket(it.id)).status, "OPEN", status);
    }
    assert.equal(good(await solve(bob, it.id)).state, "SOLVED");
    const { version } = await ticket(it.id);
    good(await solve(bob, it.id));
    assert.equal((await ticket(it.id)).version, version, "solving twice changes nothing");
    await deliver();
    assert.equal((await mail.messages(bob.email)).length, 2, "one for each answer of support, none for the rest");
  });

  await t.test("AC-OPS-085 no email for who left, and none for a business that is closing", async () => {
    const it = await ask(cleo);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [north.memberships[3]]);
    assert.equal((await ticket(it.id)).requester.active, false);
    good(await reply(devon, it.id, "Hello?"));
    await deliver();
    assert.equal((await mail.messages(cleo.email)).length, 0);
    assert.equal((await mine(ann, it.id)).messages.length, 2, "Owners still read it");
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [north.memberships[3]]);

    const other = await ask(eve, {}, south);
    good(await reply(devon, other.id, "Sent just before it closed."));
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [south.id, south.memberships[0]]);
    await deliver();
    assert.equal((await mail.messages(eve.email)).length, 0);
    refused(await reply(devon, other.id, "Anyone?"), 409, "BUSINESS_NOT_FOUND");
    good(await note(devon, other.id, "They are leaving."));
    assert.equal((await ticket(other.id)).messages.length, 3);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [south.id]);
    await clear();
  });

  await t.test("AC-OPS-086 a note stays with Folio: in every answer, email and the CRM's own database role", async () => {
    const SECRET = "Refund promised internally";
    const it = await ask(bob);
    const noted = good(await note(devon, it.id, SECRET));
    assert.deepEqual([noted.messages.at(-1).kind, noted.messages.at(-1).authorName, noted.status, noted.assignee], ["NOTE", "Devon Blake", "OPEN", null], "a note changes nothing else");
    await deliver();
    for (const who of [bob, ann]) {
      const seen = JSON.stringify([await mine(who, it.id), (await my(who, "GET")).body]);
      for (const hidden of [SECRET, "Devon", "priority", "assignee", "NORMAL"]) assert.ok(!seen.includes(hidden), hidden);
    }
    assert.ok(!(await mail.messages(bob.email)).some(({ Text }) => Text.includes(SECRET)));

    const as = async (sql, { ws = north.id, who = bob.id, params = [] } = {}) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)", [ws, who]);
        return await appRole.query(sql, params);
      } finally {
        await appRole.query("rollback");
      }
    };
    good(await reply(devon, it.id, "Hello Bob"));
    assert.equal((await as("select text from support_messages")).rowCount, 2, "the question and the answer, not the note");
    for (const sql of [
      "select internal from support_messages", "select operator_id from support_messages", "update support_messages set text = 'x'", "delete from support_messages",
      "select priority from support_requests", "select assignee_id from support_requests", "select updated_at from support_requests", "delete from support_requests",
      "update support_requests set priority = 'URGENT'", "update support_requests set assignee_id = null", "update support_requests set subject = 'x'", "update support_requests set requester_membership_id = id",
    ]) await assert.rejects(as(sql), /permission denied/, sql);
    for (const [name, scope] of [["a colleague", { who: cleo.id }], ["someone who left", { who: dan.id }], ["another workspace", { ws: south.id, who: eve.id }], ["nobody", { ws: "", who: "" }]]) {
      for (const table of ["support_requests", "support_messages"]) assert.equal((await as(`select id from ${table}`, scope)).rowCount, 0, `${name}: ${table}`);
      assert.equal((await as("update support_requests set status = 'SOLVED'", scope)).rowCount, 0, name);
    }
    const insert = "insert into support_messages (workspace_id, request_id, membership_id, internal, text) values ($1, $2, $3, $4, 'x')";
    assert.equal((await as(insert, { params: [north.id, it.id, north.memberships[2], false] })).rowCount, 1);
    for (const [name, who, params] of [
      ["in someone else's name", bob, [north.id, it.id, north.memberships[0], false]], ["as a note", bob, [north.id, it.id, north.memberships[2], true]], ["in another's request", cleo, [north.id, it.id, north.memberships[3], false]],
    ]) await assert.rejects(as(insert, { who: who.id, params }), /row-level security|support_messages_author/, name);
    await assert.rejects(as("insert into support_messages (workspace_id, request_id, operator_id, support_name, text) values ($1, $2, $3, 'Devon', 'x')", { params: [north.id, it.id, devon.id] }), /row-level security/, "as Folio");
    await assert.rejects(as("insert into support_requests (workspace_id, requester_membership_id, last_membership_id, category, subject, priority) values ($1, $2, $2, 'OTHER', 'x', 'URGENT')", { params: [north.id, north.memberships[2]] }), /row-level security/, "urgent by itself");
    await assert.rejects(as("insert into support_requests (workspace_id, requester_membership_id, last_membership_id, category, subject) values ($1, $2, $2, 'OTHER', 'x')", { params: [north.id, north.memberships[3]] }), /row-level security/, "for a colleague");
    await clear();
  });

  await t.test("a workspace that is read-only or suspended still reaches support", async () => {
    const it = await ask(bob);
    await admin.query("update subscriptions set state = 'LOCKED' where workspace_id = $1", [north.id]);
    good(await answerBack(bob, it.id, "Why is it read-only?"));
    const locked = await ask(bob, { category: "BILLING", subject: "Read-only?" });
    good(await solve(bob, locked.id));
    await admin.query("update subscriptions set state = 'ACTIVE' where workspace_id = $1", [north.id]);

    await suspend(admin, north.id);
    good(await my(ann, "GET"));
    const closed = await ask(ann, { category: "ACCOUNT", subject: "Why are we closed?" });
    good(await answerBack(ann, it.id, "We need to work."));
    good(await solve(ann, it.id));
    for (const who of [adam, bob]) {
      refused(await my(who, "GET"), 403, "WORKSPACE_SUSPENDED");
      refused(await my(who, "POST", { body: text }), 403, "WORKSPACE_SUSPENDED");
      refused(await answerBack(who, it.id, "And me?"), 403, "WORKSPACE_SUSPENDED");
      refused(await solve(who, it.id), 403, "WORKSPACE_SUSPENDED");
    }
    assert.equal((await ticket(closed.id)).business.status, "SUSPENDED");
    good(await reply(devon, closed.id, "We will tell you."));
    await deliver();
    assert.equal((await mail.messages(ann.email)).length, 1);
    await reactivate(admin, north.id);
    await clear();
  });

  await t.test("each right of the console opens its part", async () => {
    const it = await ask(bob);
    good(await staff(viewer, "GET", it.id));
    good(await viewer.call("GET", "tickets"));
    good(await viewer.call("GET", "ticket-overview"));
    for (const [method, rest, body] of [["PATCH", "", { version: 1, status: "SOLVED" }], ["POST", "/replies", { message: "x" }], ["POST", "/notes", { message: "x" }]]) {
      refused(await staff(viewer, method, it.id, rest, body), 403, "OPERATOR_FORBIDDEN");
      refused(await staff(devon, method, randomUUID(), rest, body), 404, "NOT_FOUND");
    }
    refused(await staff(devon, "GET", randomUUID()), 404, "NOT_FOUND");
    refused(await writer.call("GET", "tickets"), 403, "OPERATOR_FORBIDDEN");
    refused(await writer.call("GET", "ticket-overview"), 403, "OPERATOR_FORBIDDEN");
    refused(await staff(writer, "GET", it.id), 403, "OPERATOR_FORBIDDEN");
    assert.equal((await ticket(it.id)).version, 1);
    await clear();
  });

  await t.test("status, priority and assignee change, one version at a time", async () => {
    const it = await ask(bob);
    for (const body of [{}, { version: 1 }, { status: "SOLVED" }, { version: 1, status: "ANSWERED" }, { version: 1, priority: "HUGE" }, { version: 1, assigneeId: "devon" }, { version: 0, status: "SOLVED" }, { version: 1, status: "SOLVED", subject: "x" }]) {
      refused(await staff(devon, "PATCH", it.id, "", body), 400, "INVALID_INPUT");
    }
    refused(await update(devon, it.id, { status: "OPEN", priority: "NORMAL", assigneeId: null }), 409, "NOTHING_CHANGED");
    for (const assigneeId of [viewer.id, writer.id, randomUUID()]) refused(await update(devon, it.id, { assigneeId }), 409, "ASSIGNEE_NOT_AVAILABLE", "assigneeId");
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [sam.id]);
    refused(await update(devon, it.id, { assigneeId: sam.id }), 409, "ASSIGNEE_NOT_AVAILABLE");
    await admin.query("update operators set status = 'ACTIVE' where id = $1", [sam.id]);
    const changed = good(await update(devon, it.id, { status: "ON_HOLD", priority: "URGENT", assigneeId: sam.id }));
    assert.deepEqual([changed.status, changed.priority, changed.assignee.name, changed.version], ["ON_HOLD", "URGENT", "Sam Ortiz", 2]);
    refused(await staff(devon, "PATCH", it.id, "", { version: 1, status: "SOLVED" }), 409, "VERSION_CONFLICT");
    const race = await Promise.all(["LOW", "HIGH"].map((priority) => devon.call("PATCH", "tickets/{ticketId}", { path: `tickets/${it.id}`, body: { version: 2, priority } })));
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    good(await answerBack(bob, it.id, "Any news?"));
    refused(await staff(devon, "PATCH", it.id, "", { version: 3, status: "SOLVED" }), 409, "VERSION_CONFLICT", undefined);
    assert.equal(good(await update(devon, it.id, { assigneeId: null })).assignee, null);

    const both = await Promise.all([devon, sam].map((who) => who.call("POST", "tickets/{ticketId}/replies", { path: `tickets/${it.id}/replies`, body: { message: `From ${who.name}` } })));
    assert.deepEqual(both.map(({ status }) => status), [200, 200]);
    const now = await ticket(it.id);
    assert.equal(now.messages.length, 4, "both answers are kept");
    assert.ok([devon.id, sam.id].includes(now.assignee.id));
    await clear();
  });

  await t.test("the log says what happened, never what was written", async () => {
    const it = await ask(bob, { subject: "Logged" });
    good(await reply(devon, it.id, "Top secret answer"));
    good(await note(devon, it.id, "Top secret note"));
    good(await update(devon, it.id, { priority: "HIGH" }));
    refused(await update(devon, it.id, { priority: "HIGH" }), 409, "NOTHING_CHANGED");
    const logged = await entries("resource_id = $1", [it.id]);
    assert.deepEqual(logged.map(({ action, result }) => [action, result]), [["ticket.reply", "SUCCESS"], ["ticket.note", "SUCCESS"], ["ticket.update", "SUCCESS"], ["ticket.update", "FAILURE"]]);
    assert.ok(logged.every((entry) => entry.business_id === north.id && entry.resource_label === `${it.number} Logged`));
    assert.ok(!JSON.stringify(logged).includes("Top secret"));
    assert.deepEqual([logged[0].details.characters, logged[0].before, logged[0].after], [17, { status: "OPEN", assignee: null }, { status: "PENDING", assignee: "Devon Blake" }]);
    const { history } = await ticket(it.id);
    assert.deepEqual(history.map(({ action }) => action), ["ticket.update", "ticket.note", "ticket.reply"]);
    await clear();
  });

  await t.test("the list searches, filters, sorts and pages, and the counts agree", async () => {
    const a = await ask(bob, { subject: "Alpha 100%" });
    const b = await ask(cleo, { subject: "beta", category: "BILLING" });
    const c = await ask(eve, { subject: "Gamma", category: "HOW_TO" }, south);
    good(await update(devon, b.id, { priority: "URGENT", assigneeId: devon.id }));
    good(await update(devon, c.id, { status: "SOLVED", priority: "URGENT" }));
    const list = async (query) => {
      await liftLimits();
      const { status, body } = await viewer.call("GET", "tickets", { path: `tickets?${query}` });
      return status === 200 ? body.data.map(({ subject }) => subject) : body.error.code;
    };
    assert.deepEqual(await list(""), ["Gamma", "beta", "Alpha 100%"], "what changed last comes first");
    assert.deepEqual(await list(`search=${a.number}`), ["Alpha 100%"]);
    assert.deepEqual(await list(`search=${b.number.slice(3)}`), ["beta"]);
    assert.deepEqual(await list(`search=${c.number.toLowerCase()}`), ["Gamma"]);
    assert.deepEqual(await list("search=100%25"), ["Alpha 100%"]);
    assert.deepEqual(await list("search=_"), []);
    assert.deepEqual(await list("search=southwind"), ["Gamma"]);
    assert.deepEqual(await list(`search=${encodeURIComponent(cleo.email)}`), ["beta"]);
    assert.deepEqual(await list("status=OPEN&sort=subject"), ["Alpha 100%", "beta"]);
    assert.deepEqual(await list("priority=URGENT&sort=-subject"), ["Gamma", "beta"]);
    assert.deepEqual(await list("category=BILLING,HOW_TO&sort=subject"), ["beta", "Gamma"]);
    assert.deepEqual(await list(`assignee=${devon.id}`), ["beta"]);
    assert.deepEqual(await list("assignee=none&sort=subject"), ["Alpha 100%", "Gamma"]);
    assert.deepEqual(await list(`assignee=none,${devon.id}&sort=number`), ["Alpha 100%", "beta", "Gamma"]);
    assert.deepEqual(await list(`business=${south.id}`), ["Gamma"]);
    assert.deepEqual(await list("sort=priority&limit=1"), ["Alpha 100%"]);
    assert.deepEqual(await list("sort=-status&limit=1"), ["Gamma"]);
    assert.deepEqual(await list("sort=assignee&limit=1"), ["beta"], "without a name last");
    assert.deepEqual(await list("sort=subject&limit=1&page=2"), ["beta"]);
    for (const query of ["status=WAITING", "priority=X", "category=X", "assignee=devon", "business=1", "sort=reach", "limit=101", "page=0", "x=1"]) assert.equal(await list(query), "INVALID_INPUT", query);

    const counts = good(await viewer.call("GET", "ticket-overview"));
    assert.deepEqual([counts.open, counts.pending, counts.unassigned, counts.urgent], [2, 0, 1, 1], "solved ones wait for nobody");
    assert.deepEqual(counts.assignees.map(({ name }) => name), ["Devon Blake", "Sam Ortiz"], "only who may answer");
    const of = (await ticket(a.id)).others;
    assert.deepEqual(of.map(({ subject }) => subject), ["beta"], "of the same business only");
  });

  await t.test("the overview, the search and notices tell those who may see tickets", async () => {
    await liftLimits();
    const seen = good(await devon.call("GET", "overview")).attention;
    assert.equal(seen.unassignedTickets, 1);
    assert.ok(!good(await writer.call("GET", "overview")).attention.unassignedTickets);
    const found = good(await devon.call("GET", "search", { path: "search?search=Alpha" }));
    assert.deepEqual(found.tickets.map(({ subject, businessName }) => [subject, businessName]), [["Alpha 100%", "Northwind"]]);
    assert.ok(!good(await writer.call("GET", "search", { path: "search?search=Alpha" })).tickets?.length);

    const notices = worker.get(Notices);
    // The worker looks every minute by itself, so a slow run may have told of tickets that nobody had yet.
    await admin.query("delete from operator_notifications");
    await Promise.all([notices.round(), app.get(Notices).round()]);
    await notices.round();
    const { rows: [{ id }] } = await admin.query("select id from support_requests where subject = 'Alpha 100%'");
    const { rows } = await admin.query("select operator_id, count(*)::int as n from operator_notifications where kind = 'UNASSIGNED_TICKET' and subject = $1 group by 1 order by 1", [id]);
    assert.deepEqual(rows, [devon.id, sam.id, viewer.id].sort().map((operator_id) => ({ operator_id, n: 1 })), "each once");
    const told = good(await devon.call("GET", "notifications")).items.filter(({ kind }) => kind === "UNASSIGNED_TICKET");
    assert.deepEqual(told.filter(({ target }) => target === id).map(({ label }) => label), ["Northwind"]);
    assert.equal(await count("select count(*) from operator_notifications n join support_requests r on r.id::text = n.subject where r.subject in ('beta', 'Gamma')"), 0, "not for what somebody has or what is solved");
  });

  await t.test("a business that is erased takes its requests with it", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "operator-console.support-requests");
    for (let round = 0; round < 6; round += 1) await drizzle(admin).transaction((tx) => purger.purge(tx, north.id, 1));
    for (const table of ["support_requests", "support_messages"]) {
      const { rows } = await admin.query(`select distinct workspace_id from ${table}`);
      assert.deepEqual(rows.map((row) => row.workspace_id), [south.id], table);
    }
  });
});
