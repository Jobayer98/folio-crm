import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { consentOf, setConsent } from "../dist/communication/public.js";
import { Merges } from "../dist/customers/merges.js";
import { Database, WorkspaceErasure } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  consent: `${W}/{personType}/{recordId}/consent`,
  merge: `${W}/contacts/merge`,
  undo: `${W}/merges/{jobId}/undo`,
  convert: `${W}/leads/{leadId}/convert`,
};

// TC-COM-011, the consent part (AC-COM-029): who may read and record consent, what is kept, and that a "no" survives
// merges, conversions and changes made at the same moment.
test("TC-COM-011 AC-COM-029 consent against PostgreSQL and Redis", async (t) => {
  const { admin, adminSession, appRole, user, workspace, cleanup } = await startStack(t, "folio_consent_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const database = app.get(Database);

  const [owner, rae, tom, cleo, outsider] = await Promise.all(["Olga Owner", "Rae Rep", "Tom Rep", "Cleo Custom", "Otis Out"].map((name) => user(name)));
  const ws = await workspace("Consent Co", [{ user: owner, role: "OWNER" }, { user: rae, role: "REP" }, { user: tom, role: "REP" }, { user: cleo, role: "REP" }]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, raeId, tomId, cleoId] = ws.memberships;
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const path = (template, values) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);

  let serial = 0;
  const contact = async (ownerMembershipId = raeId) =>
    (await one("insert into contacts (workspace_id, last_name, email, owner_membership_id) values ($1, 'Person', $2, $3) returning id", [ws.id, `person${++serial}@example.test`, ownerMembershipId])).id;
  const lead = async (ownerMembershipId = raeId) =>
    (await one("insert into leads (workspace_id, last_name, email, owner_membership_id, status) values ($1, 'Lead', $2, $3, 'QUALIFIED') returning id", [ws.id, `lead${++serial}@example.test`, ownerMembershipId])).id;
  const at = (personType, recordId, workspaceId = ws.id) => path(T.consent, { workspaceId, personType, recordId });
  const read = (as, type, id) => call("GET", T.consent, { path: at(type, id), as });
  const change = (as, type, id, ...changes) =>
    call("PATCH", T.consent, { path: at(type, id), as, body: { changes: changes.map(([channel, status, expectedVersion]) => ({ channel, status, expectedVersion })) } });
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body.error.code], [status, code], JSON.stringify(res.body));
  const state = (consent, channel) => consent.channels.find((entry) => entry.channel === channel);
  const states = async (type, id) => Object.fromEntries(ok(await read(owner, type, id)).channels.map(({ channel, status }) => [channel, status]));
  const system = (type, id, channel, status, source = "UNSUBSCRIBE_LINK") =>
    database.run({ workspaceId: ws.id }, (tx) => setConsent(tx, { workspaceId: ws.id, person: { type, id }, channel, status, source }));
  const asked = (type, channel, ids) => database.run({ workspaceId: ws.id }, async (tx) => Object.fromEntries(await consentOf(tx, ws.id, type, channel, ids)));
  const startMerge = async (survivorId, loserId) => {
    const body = { survivorId, loserId, resolution: {}, expectedVersions: { survivor: 0, loser: 0 } };
    for (const side of ["survivor", "loser"]) body.expectedVersions[side] = (await one("select version from contacts where id = $1", [body[`${side}Id`]])).version;
    return ok(await call("POST", T.merge, { path: path(T.merge), as: owner, body, headers: { "Idempotency-Key": randomUUID() } }), 202).id;
  };
  const finishMerge = async (jobId) => {
    await app.get(Merges).run({ workspaceId: ws.id, jobId });
    assert.equal((await one("select status from merge_jobs where id = $1", [jobId])).status, "COMPLETED");
    return jobId;
  };
  const merge = async (survivorId, loserId) => finishMerge(await startMerge(survivorId, loserId));
  /** Goes on once `work` waits for a row that another session holds. */
  const waits = async (work) => {
    let answered = false;
    void work.finally(() => (answered = true)).catch(() => {});
    while ((await one("select count(*)::int as n from pg_locks where not granted")).n === 0) {
      assert.equal(answered, false, "it waited");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const undo = (jobId) => call("POST", T.undo, { path: path(T.undo, { jobId }), as: owner });
  const convert = (leadId, contactId) =>
    call("POST", T.convert, {
      path: path(T.convert, { leadId }),
      as: owner,
      body: { contact: { mode: "reuse", id: contactId }, company: { mode: "none" } },
      headers: { "Idempotency-Key": randomUUID() },
    });

  await t.test("AC-COM-029 a member's change keeps source, member and time, adds to the history and is audited", async () => {
    for (const [type, id] of [["contacts", await contact()], ["leads", await lead()]]) {
      const empty = ok(await read(rae, type, id));
      assert.deepEqual(empty.channels.map(({ channel, status, source, changedAt, version }) => [channel, status, source, changedAt, version]), [["EMAIL", "UNKNOWN", null, null, 0], ["WHATSAPP", "UNKNOWN", null, null, 0]]);
      assert.deepEqual([empty.history, empty.hasOlder, empty.canChange], [[], false, true]);

      const before = Date.now();
      ok(await change(rae, type, id, ["EMAIL", "SUBSCRIBED", 0]));
      const saved = ok(await change(rae, type, id, ["EMAIL", "UNSUBSCRIBED", 1]));
      const email = state(saved, "EMAIL");
      assert.deepEqual([email.status, email.source, email.changedBy, email.version], ["UNSUBSCRIBED", "MEMBER", { membershipId: raeId, name: "Rae Rep" }, 2]);
      assert.ok(Math.abs(Date.parse(email.changedAt) - before) < 60_000);
      assert.deepEqual(saved.history.map(({ channel, status, source }) => [channel, status, source]), [["EMAIL", "UNSUBSCRIBED", "MEMBER"], ["EMAIL", "SUBSCRIBED", "MEMBER"]]);
      assert.deepEqual(ok(await read(rae, type, id)), saved);

      // The same state again adds nothing, even with the version from before.
      ok(await change(rae, type, id, ["EMAIL", "UNSUBSCRIBED", 1]));
      const { rows } = await admin.query("select actor_membership_id, entity_type, changes from audit_logs where action = 'consent.changed' and entity_id = $1 order by occurred_at, id", [id]);
      assert.deepEqual(rows, [["UNKNOWN", "SUBSCRIBED"], ["SUBSCRIBED", "UNSUBSCRIBED"]].map(([old, next]) => ({
        actor_membership_id: raeId,
        entity_type: type === "contacts" ? "contact" : "lead",
        changes: { channel: "EMAIL", status: { old, new: next }, source: "MEMBER" },
      })));
      assert.equal(ok(await read(rae, type, id)).history.length, 2);
    }
  });

  await t.test("AC-COM-029 a hidden, foreign or unknown record is the same 404 to read and to change, and nothing is kept", async () => {
    const [mine, myLead, hers] = [await contact(ownerId), await lead(ownerId), await contact()];
    for (const [as, where] of [
      [tom, at("contacts", mine)],
      [tom, at("leads", myLead)],
      [owner, at("leads", mine)],
      [owner, at("contacts", randomUUID())],
      [owner, at("companies", mine)],
      [outsider, at("contacts", mine)],
      [outsider, at("contacts", mine, elsewhere.id)],
    ]) {
      refused(await call("GET", T.consent, { path: where, as }), 404, "NOT_FOUND");
      refused(await call("PATCH", T.consent, { path: where, as, body: { changes: [{ channel: "EMAIL", status: "SUBSCRIBED", expectedVersion: 0 }] } }), 404, "NOT_FOUND");
    }
    assert.equal((await one("select count(*)::int as n from channel_consents where contact_id = $1 or lead_id = $2", [mine, myLead])).n, 0);

    // A custom role: reading contacts shows their consent and no lead's; recording it is a right of its own.
    const role = await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Reader', $2) returning id", [ws.id, ownerId]);
    await admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, 'contacts.read', 'ALL')", [ws.id, role.id]);
    await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [cleoId, role.id]);
    assert.equal(ok(await read(cleo, "contacts", hers)).canChange, false);
    refused(await read(cleo, "leads", myLead), 404, "NOT_FOUND");
    refused(await change(cleo, "contacts", hers, ["EMAIL", "SUBSCRIBED", 0]), 403, "FORBIDDEN");
    await admin.query("insert into custom_role_grants (workspace_id, role_id, permission) values ($1, $2, 'consent.write')", [ws.id, role.id]);
    ok(await change(cleo, "contacts", hers, ["EMAIL", "SUBSCRIBED", 0]));
    refused(await change(cleo, "leads", myLead, ["EMAIL", "SUBSCRIBED", 0]), 404, "NOT_FOUND");
  });

  await t.test("BR-COM-022 a stale change saves nothing, bad input is refused, archived records are read only", async () => {
    const id = await contact();
    ok(await change(rae, "contacts", id, ["WHATSAPP", "SUBSCRIBED", 0]));
    await system("CONTACT", id, "WHATSAPP", "UNSUBSCRIBED");
    refused(await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 0], ["WHATSAPP", "UNKNOWN", 1]), 409, "VERSION_CONFLICT");
    assert.deepEqual(await states("contacts", id), { EMAIL: "UNKNOWN", WHATSAPP: "UNSUBSCRIBED" });
    refused(await change(rae, "contacts", id), 400, "INVALID_INPUT");
    refused(await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 0], ["EMAIL", "UNSUBSCRIBED", 0]), 400, "INVALID_INPUT");

    const first = await contact();
    const answers = await Promise.all(["SUBSCRIBED", "UNSUBSCRIBED", "SUBSCRIBED", "UNSUBSCRIBED"].map((status) => change(rae, "contacts", first, ["EMAIL", status, 0])));
    assert.deepEqual([...new Set(answers.map(({ status }) => status))].sort(), [200, 409]);
    assert.equal(ok(await read(rae, "contacts", first)).history.length, 1);

    await admin.query("update contacts set archived_at = now() where id = $1", [id]);
    assert.equal(ok(await read(rae, "contacts", id)).canChange, false);
    refused(await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 0]), 409, "RECORD_ARCHIVED");
  });

  await t.test("BR-COM-022 a merge keeps the no of either contact, undo gives both back, and a later no blocks undo", async () => {
    const [survivor, loser] = [await contact(), await contact()];
    ok(await change(rae, "contacts", survivor, ["EMAIL", "SUBSCRIBED", 0]));
    ok(await change(rae, "contacts", loser, ["EMAIL", "UNSUBSCRIBED", 0], ["WHATSAPP", "SUBSCRIBED", 0]));
    const job = await merge(survivor, loser);
    const merged = ok(await read(rae, "contacts", survivor));
    assert.deepEqual(merged.channels.map(({ status, source }) => [status, source]), [["UNSUBSCRIBED", "MERGE"], ["SUBSCRIBED", "MEMBER"]]);
    assert.deepEqual(merged.history.map(({ channel, source }) => `${channel} ${source}`).sort(), ["EMAIL MEMBER", "EMAIL MEMBER", "EMAIL MERGE", "WHATSAPP MEMBER"]);
    ok(await undo(job));
    assert.deepEqual([await states("contacts", survivor), await states("contacts", loser)], [{ EMAIL: "SUBSCRIBED", WHATSAPP: "UNKNOWN" }, { EMAIL: "UNSUBSCRIBED", WHATSAPP: "SUBSCRIBED" }]);
    assert.equal(ok(await read(rae, "contacts", loser)).history.length, 2);

    const again = await merge(survivor, loser);
    await system("CONTACT", loser, "WHATSAPP", "UNSUBSCRIBED", "KEYWORD");
    refused(await undo(again), 409, "MERGE_UNDO_CONFLICT");
    assert.deepEqual(await states("contacts", survivor), { EMAIL: "UNSUBSCRIBED", WHATSAPP: "UNSUBSCRIBED" });
  });

  await t.test("BR-COM-022 a conversion carries the lead's answer, never over a no, and the lead is read only after", async () => {
    const [leadId, contactId] = [await lead(), await contact()];
    ok(await change(rae, "leads", leadId, ["EMAIL", "SUBSCRIBED", 0], ["WHATSAPP", "SUBSCRIBED", 0]));
    ok(await change(rae, "contacts", contactId, ["WHATSAPP", "UNSUBSCRIBED", 0]));
    ok(await convert(leadId, contactId));
    const carried = ok(await read(rae, "contacts", contactId));
    assert.deepEqual(carried.channels.map(({ status, source }) => [status, source]), [["SUBSCRIBED", "CONVERSION"], ["UNSUBSCRIBED", "MEMBER"]]);
    refused(await change(rae, "leads", leadId, ["EMAIL", "UNSUBSCRIBED", 1]), 409, "LEAD_CONVERTED");
  });

  await t.test("BR-COM-022 a no given while the lead is converted is not overwritten by the lead's yes", async () => {
    const [leadId, contactId] = [await lead(), await contact()];
    ok(await change(rae, "leads", leadId, ["EMAIL", "SUBSCRIBED", 0]));
    const session = await adminSession();
    await session.query("begin");
    await session.query("insert into channel_consents (workspace_id, contact_id, channel, status, source) values ($1, $2, 'EMAIL', 'UNSUBSCRIBED', 'UNSUBSCRIBE_LINK')", [ws.id, contactId]);
    const converting = convert(leadId, contactId);
    await waits(converting);
    await session.query("commit");
    ok(await converting);
    assert.equal((await states("contacts", contactId)).EMAIL, "UNSUBSCRIBED");
  });

  await t.test("BR-COM-022 an unsubscribe counts whichever record of the person is asked about", async () => {
    const [leadId, first, second, stranger] = [await lead(), await contact(), await contact(), await lead()];
    ok(await change(rae, "leads", leadId, ["EMAIL", "SUBSCRIBED", 0]));
    ok(await change(rae, "contacts", second, ["EMAIL", "SUBSCRIBED", 0]));
    ok(await convert(leadId, first));
    await merge(second, first);
    assert.deepEqual(await asked("LEAD", "EMAIL", [leadId, stranger]), { [leadId]: "SUBSCRIBED", [stranger]: "UNKNOWN" });
    // The link was in an email to the lead.
    await system("LEAD", leadId, "EMAIL", "UNSUBSCRIBED");
    assert.equal((await states("contacts", second)).EMAIL, "UNSUBSCRIBED");
    assert.deepEqual(await asked("LEAD", "EMAIL", [leadId, stranger]), { [leadId]: "UNSUBSCRIBED", [stranger]: "UNKNOWN" });
    assert.deepEqual(await asked("CONTACT", "EMAIL", [first, second]), { [first]: "UNSUBSCRIBED", [second]: "UNSUBSCRIBED" });
    assert.deepEqual(await asked("CONTACT", "WHATSAPP", []), {});
  });

  await t.test("BR-COM-022 the application's role sees its workspace only and can neither delete consent nor rewrite its history", async () => {
    const id = await contact();
    ok(await change(rae, "contacts", id, ["EMAIL", "UNSUBSCRIBED", 0]));
    const seen = async (workspaceId, table) => {
      await appRole.query("select set_config('app.workspace_id', $1, false)", [workspaceId]);
      return (await appRole.query(`select 1 from ${table} where contact_id = $1`, [id])).rowCount;
    };
    for (const table of ["channel_consents", "channel_consent_events"]) {
      assert.deepEqual([await seen(ws.id, table), await seen(elsewhere.id, table), await seen("", table)], [1, 0, 0], table);
      await assert.rejects(appRole.query(`delete from ${table}`), { code: "42501" }, table);
      await assert.rejects(appRole.query(`truncate ${table}`), { code: "42501" }, table);
    }
    await assert.rejects(appRole.query("update channel_consent_events set status = 'SUBSCRIBED'"), { code: "42501" });
    await seen(elsewhere.id, "channel_consents");
    await assert.rejects(appRole.query("insert into channel_consents (workspace_id, contact_id, channel, status, source) values ($1, $2, 'WHATSAPP', 'SUBSCRIBED', 'FORM')", [ws.id, id]), { code: "42501" });
    // A contact of another workspace, under that workspace's own ID.
    await assert.rejects(admin.query("insert into channel_consents (workspace_id, contact_id, channel, status, source) values ($1, $2, 'WHATSAPP', 'SUBSCRIBED', 'FORM')", [elsewhere.id, id]), { code: "23503" });
  });

  await t.test("AC-COM-029 a refused request changes nothing: no session, wrong fields, wrong address", async () => {
    const id = await contact();
    const body = { changes: [{ channel: "EMAIL", status: "SUBSCRIBED", expectedVersion: 0 }] };
    const send = (sent, to = at("contacts", id)) => call("PATCH", T.consent, { path: to, as: rae, body: sent });
    refused(await call("GET", T.consent, { path: at("contacts", id) }), 401, "UNAUTHORIZED");
    refused(await call("PATCH", T.consent, { path: at("contacts", id), body }), 401, "UNAUTHORIZED");
    const [change] = body.changes;
    for (const sent of [
      {},
      [],
      { changes: null },
      { changes: [{ ...change, channel: "SMS" }] },
      { changes: [{ ...change, status: "NO" }] },
      { changes: [{ ...change, status: null }] },
      { changes: [{ ...change, expectedVersion: -1 }] },
      { changes: [{ ...change, expectedVersion: "0" }] },
      { changes: [{ channel: "EMAIL", status: "SUBSCRIBED" }] },
      // Nobody says themselves where an answer came from, who recorded it or when.
      { changes: [{ ...change, source: "FORM" }] },
      { changes: [{ ...change, changedAt: "2020-01-01T00:00:00.000Z" }] },
      { ...body, changedByMembershipId: ownerId },
    ]) {
      refused(await send(sent), 400, "INVALID_INPUT");
    }
    refused(await send(body, at("contacts", "1")), 400, "INVALID_INPUT");
    refused(await send(body, `${at("contacts", id)}?force=1`), 400, "INVALID_INPUT");
    refused(await call("GET", T.consent, { path: `${at("contacts", id)}?limit=5`, as: rae }), 400, "INVALID_INPUT");
    const kept = await one("select (select count(*) from channel_consents where contact_id = $1)::int + (select count(*) from channel_consent_events where contact_id = $1)::int + (select count(*) from audit_logs where entity_id = $1)::int as n", [id]);
    assert.equal(kept.n, 0);
  });

  await t.test("BR-COM-024 whoever sees the record records consent, also when it is only shared to read", async () => {
    const mine = await contact(ownerId);
    refused(await read(tom, "contacts", mine), 404, "NOT_FOUND");
    await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_membership_id, access, created_by_membership_id) values ($1, 'CONTACT', $2, $3, 'READ', $4)", [ws.id, mine, tomId, ownerId]);
    assert.equal(ok(await read(tom, "contacts", mine)).canChange, true);
    const saved = ok(await change(tom, "contacts", mine, ["WHATSAPP", "SUBSCRIBED", 0]));
    assert.equal(state(saved, "WHATSAPP").changedBy.name, "Tom Rep");
    // Who left the workspace keeps their name in the history.
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [tomId]);
    assert.equal(ok(await read(owner, "contacts", mine)).history[0].changedBy.name, "Tom Rep");
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [tomId]);
    refused(await change(rae, "leads", await lead(ownerId), ["EMAIL", "SUBSCRIBED", 0]), 404, "NOT_FOUND");

    const archived = await lead();
    await admin.query("update leads set archived_at = now() where id = $1", [archived]);
    assert.equal(ok(await read(rae, "leads", archived)).canChange, false);
    refused(await change(rae, "leads", archived, ["EMAIL", "SUBSCRIBED", 0]), 409, "RECORD_ARCHIVED");
  });

  await t.test("BR-COM-022 both channels save together or not at all, and every state can follow every other", async () => {
    const id = await contact();
    ok(await change(rae, "contacts", id, ["WHATSAPP", "SUBSCRIBED", 0], ["EMAIL", "UNSUBSCRIBED", 0]));
    assert.deepEqual(await states("contacts", id), { EMAIL: "UNSUBSCRIBED", WHATSAPP: "SUBSCRIBED" });
    refused(await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 1], ["WHATSAPP", "UNSUBSCRIBED", 9]), 409, "VERSION_CONFLICT");
    assert.deepEqual(await states("contacts", id), { EMAIL: "UNSUBSCRIBED", WHATSAPP: "SUBSCRIBED" }, "the first of the two is not kept either");
    const back = ok(await change(rae, "contacts", id, ["EMAIL", "UNKNOWN", 1]));
    assert.deepEqual([state(back, "EMAIL").status, state(back, "EMAIL").source, state(back, "EMAIL").version], ["UNKNOWN", "MEMBER", 2]);
    assert.equal(back.history.length, 3);
    // Two members, one channel each, at the same moment: neither stops the other.
    const both = await contact();
    const answers = await Promise.all([change(rae, "contacts", both, ["EMAIL", "SUBSCRIBED", 0]), change(owner, "contacts", both, ["WHATSAPP", "UNSUBSCRIBED", 0])]);
    assert.deepEqual(answers.map(({ status }) => status), [200, 200]);
    assert.deepEqual(await states("contacts", both), { EMAIL: "SUBSCRIBED", WHATSAPP: "UNSUBSCRIBED" });
  });

  await t.test("BR-COM-022 the page shows the latest 50 changes, newest first, and says when there are more", async () => {
    const id = await lead();
    for (let version = 0; version < 50; version += 1) ok(await change(rae, "leads", id, ["EMAIL", version % 2 ? "UNSUBSCRIBED" : "SUBSCRIBED", version]));
    const full = ok(await read(rae, "leads", id));
    assert.deepEqual([full.history.length, full.hasOlder], [50, false]);
    const more = ok(await change(rae, "leads", id, ["EMAIL", "SUBSCRIBED", 50]));
    assert.deepEqual([more.history.length, more.hasOlder, more.history[0].status], [50, true, "SUBSCRIBED"]);
    assert.equal(more.history.some((entry) => entry.id === full.history.at(-1).id), false, "the oldest is the one left out");
    const times = more.history.map(({ changedAt }) => changedAt);
    assert.deepEqual(times, [...times].sort().reverse());
  });

  await t.test("BR-COM-022 a merge that runs while the survivor answers for the first time ends, and the no stays", async () => {
    const [survivor, loser] = [await contact(), await contact()];
    ok(await change(rae, "contacts", loser, ["EMAIL", "SUBSCRIBED", 0]));
    const job = await startMerge(survivor, loser);
    const session = await adminSession();
    await session.query("begin");
    await session.query("insert into channel_consents (workspace_id, contact_id, channel, status, source) values ($1, $2, 'EMAIL', 'UNSUBSCRIBED', 'UNSUBSCRIBE_LINK')", [ws.id, survivor]);
    const finishing = finishMerge(job);
    await waits(finishing);
    await session.query("commit");
    await finishing;
    assert.deepEqual(await states("contacts", survivor), { EMAIL: "UNSUBSCRIBED", WHATSAPP: "UNKNOWN" });
    ok(await undo(job));
    assert.deepEqual([(await states("contacts", survivor)).EMAIL, (await states("contacts", loser)).EMAIL], ["UNSUBSCRIBED", "SUBSCRIBED"]);
  });

  await t.test("BR-COM-022 a merge decides every pair of answers, and undo puts every pair back", async () => {
    const pairs = [];
    for (const own of [null, "UNKNOWN", "SUBSCRIBED", "UNSUBSCRIBED"]) for (const other of [null, "UNKNOWN", "SUBSCRIBED", "UNSUBSCRIBED"]) pairs.push([own, other]);
    const rank = ["UNKNOWN", "SUBSCRIBED", "UNSUBSCRIBED"];
    // UNKNOWN that somebody recorded: an answer taken back.
    const record = async (id, status) => {
      if (status === "UNKNOWN") await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 0]);
      if (status) ok(await change(rae, "contacts", id, ["EMAIL", status, status === "UNKNOWN" ? 1 : 0]));
    };
    for (const [own, other] of pairs) {
      const [survivor, loser] = [await contact(), await contact()];
      await record(survivor, own);
      await record(loser, other);
      const before = [ok(await read(rae, "contacts", survivor)), ok(await read(rae, "contacts", loser))];
      const job = await merge(survivor, loser);
      const wanted = rank[Math.max(rank.indexOf(own ?? "UNKNOWN"), rank.indexOf(other ?? "UNKNOWN"))];
      assert.equal((await states("contacts", survivor)).EMAIL, wanted, `${own} and ${other}`);
      ok(await undo(job));
      for (const [index, id] of [survivor, loser].entries()) {
        const now = state(ok(await read(rae, "contacts", id)), "EMAIL");
        const then = state(before[index], "EMAIL");
        for (const key of ["status", "source", "changedBy", "changedAt"]) assert.deepEqual(now[key], then[key], `${own} and ${other}: ${key}`);
      }
    }
  });

  await t.test("BR-COM-022 what the survivor says later on a channel the other never answered stays with it after undo", async () => {
    const [survivor, loser] = [await contact(), await contact()];
    ok(await change(rae, "contacts", loser, ["WHATSAPP", "SUBSCRIBED", 0]));
    const job = await merge(survivor, loser);
    ok(await change(rae, "contacts", survivor, ["EMAIL", "UNSUBSCRIBED", 0]));
    ok(await undo(job));
    assert.deepEqual([await states("contacts", survivor), await states("contacts", loser)], [{ EMAIL: "UNSUBSCRIBED", WHATSAPP: "UNKNOWN" }, { EMAIL: "UNKNOWN", WHATSAPP: "SUBSCRIBED" }]);
  });

  await t.test("BR-COM-022 a conversion to a new contact takes every answer along, once, and is audited", async () => {
    const leadId = await lead();
    ok(await change(rae, "leads", leadId, ["EMAIL", "UNSUBSCRIBED", 0]));
    const [key, email] = [randomUUID(), `new${++serial}@example.test`];
    const send = () =>
      call("POST", T.convert, { path: path(T.convert, { leadId }), as: owner, body: { contact: { mode: "create", fields: { lastName: "Person", email } }, company: { mode: "none" } }, headers: { "Idempotency-Key": key } });
    ok(await send());
    // The same request again, as after a lost answer.
    ok(await send());
    const { converted_contact_id: contactId } = await one("select converted_contact_id from leads where id = $1", [leadId]);
    const carried = ok(await read(owner, "contacts", contactId));
    assert.deepEqual([state(carried, "EMAIL").status, state(carried, "EMAIL").source, state(carried, "EMAIL").changedBy.name, carried.history.length], ["UNSUBSCRIBED", "CONVERSION", "Olga Owner", 1]);
    const { rows } = await admin.query("select changes from audit_logs where action = 'consent.changed' and entity_id = $1", [contactId]);
    assert.deepEqual(rows, [{ changes: { channel: "EMAIL", status: { old: "UNKNOWN", new: "UNSUBSCRIBED" }, source: "CONVERSION" } }]);
    const old = ok(await read(rae, "leads", leadId));
    assert.deepEqual([old.canChange, old.history.length], [false, 1], "the lead keeps its own history");
  });

  await t.test("BR-COM-022 a system change that the caller takes back leaves nothing, and a missing person is 404", async () => {
    const id = await contact();
    await assert.rejects(
      database.run({ workspaceId: ws.id }, async (tx) => {
        await setConsent(tx, { workspaceId: ws.id, person: { type: "CONTACT", id }, channel: "EMAIL", status: "UNSUBSCRIBED", source: "UNSUBSCRIBE_LINK" });
        throw new Error("taken back");
      }),
      (error) => error.cause?.message === "taken back",
    );
    assert.equal(ok(await read(rae, "contacts", id)).history.length, 0);
    await system("CONTACT", id, "EMAIL", "UNSUBSCRIBED");
    await system("CONTACT", id, "EMAIL", "UNSUBSCRIBED");
    const saved = ok(await read(rae, "contacts", id));
    assert.deepEqual([state(saved, "EMAIL").source, state(saved, "EMAIL").changedBy, saved.history.length], ["UNSUBSCRIBE_LINK", null, 1], "the link opened twice counts once");
    const { actor_type: actor } = await one("select actor_type from audit_logs where action = 'consent.changed' and entity_id = $1", [id]);
    assert.equal(actor, "SYSTEM");
    for (const type of ["CONTACT", "LEAD"]) await assert.rejects(system(type, randomUUID(), "EMAIL", "UNSUBSCRIBED"), (error) => error.getStatus() === 404);
  });

  await t.test("BR-COM-022 without Conversations both operations are refused, and the answers are there when it is back", async () => {
    const id = await contact();
    ok(await change(rae, "contacts", id, ["EMAIL", "UNSUBSCRIBED", 0]));
    await admin.query("insert into platform_modules (key, availability) values ('conversations', 'PLANNED')");
    refused(await read(rae, "contacts", id), 404, "NOT_FOUND");
    refused(await change(rae, "contacts", id, ["EMAIL", "SUBSCRIBED", 1]), 404, "NOT_FOUND");
    await admin.query("delete from platform_modules where key = 'conversations'");
    assert.equal((await states("contacts", id)).EMAIL, "UNSUBSCRIBED");
  });

  await t.test("AC-COM-022 erasing a workspace removes its consent and history of contacts and leads, and no other's", async () => {
    const leaver = await user("Lena Leaver");
    const going = await workspace("Going Co", [{ user: leaver, role: "OWNER" }]);
    const contactId = (await one("insert into contacts (workspace_id, last_name) values ($1, 'Person') returning id", [going.id])).id;
    const leadId = (await one("insert into leads (workspace_id, last_name) values ($1, 'Lead') returning id", [going.id])).id;
    for (const [type, id] of [["contacts", contactId], ["leads", leadId]]) {
      ok(await call("PATCH", T.consent, { path: at(type, id, going.id), as: leaver, body: { changes: [{ channel: "EMAIL", status: "UNSUBSCRIBED", expectedVersion: 0 }] } }));
    }
    const rows = async (id) => (await one("select (select count(*)::int from channel_consents where workspace_id = $1) as states, (select count(*)::int from channel_consent_events where workspace_id = $1) as history", [id]));
    const others = await rows(ws.id);
    assert.deepEqual(await rows(going.id), { states: 2, history: 2 });
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now() - interval '31 days', erasure_due_at = now(), erasure_requested_by = $2 where id = $1", [going.id, going.memberships[0]]);
    await app.get(WorkspaceErasure).erase(going.id);
    assert.equal(await one("select 1 from workspaces where id = $1", [going.id]), undefined);
    assert.deepEqual(await rows(going.id), { states: 0, history: 0 });
    assert.deepEqual(await rows(ws.id), others);
  });
});
