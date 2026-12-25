import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readOperatorEmailDomains } from "@folio/config/env";
import { operatorPermissions } from "@folio/contracts/operator-console";
import { startWorker } from "../dist/worker.js";
import { PASSWORD, codeFor, startConsole } from "./operator-stack.mjs";

const REASON = "Agreed with the platform lead";

test("the domains administrators may be invited from", () => {
  const read = (value, production) => readOperatorEmailDomains({ OPERATOR_EMAIL_DOMAINS: value, ...(production && { NODE_ENV: "production" }) });
  assert.equal(read(undefined), null, "any address during development");
  assert.deepEqual(read("", true), [], "none in production until it is set");
  assert.deepEqual(read(" Folio.example, ops.folio.example ,", true), ["folio.example", "ops.folio.example"]);
  for (const wrong of ["folio", "@folio.example", "*.folio.example", "folio.example;x.y", "-a.example", "a..example"]) assert.throws(() => read(wrong), /OPERATOR_EMAIL_DOMAINS/, wrong);
});

// TC-OPS-005, and the part of TC-OPS-004 about changes of administrators.
test("TC-OPS-005 administrators and their roles", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  process.env.OPERATOR_EMAIL_DOMAINS = "folio.test, ops.folio.test";
  const { admin, browser, count, mail, cleanup, accept, operator, entries, forgetCodes, liftLimits } = await startConsole(t, "folio_operator_admins_test", { mail: true });
  const roleId = async (name) => (await admin.query("select id from operator_roles where name = $1", [name])).rows[0].id;
  const row = async (id) => (await admin.query("select o.*, r.name as role from operators o join operator_roles r on r.id = o.role_id where o.id = $1", [id])).rows[0];
  const get = async (who, id) => (await who.call("GET", "operators/{operatorId}", { path: `operators/${id}` })).body.data;
  const act = (who, id, what, body) => who.call(what === "role" ? "PUT" : "POST", `operators/{operatorId}/${what}`, { path: `operators/${id}/${what}`, body });
  /** With the version of this moment. */
  const actNow = async (who, id, what, more = {}) => act(who, id, what, { version: (await row(id)).version, reason: REASON, ...more });
  const signIn = async (who) => {
    await forgetCodes();
    await liftLimits();
    const client = await browser();
    const first = await client.call("POST", "login", { body: { email: who.email, password: PASSWORD } });
    return { client, first };
  };

  /** The newest email to an address, once there are this many. */
  const newestMail = async (address, total) => {
    for (let i = 0; i < 100; i += 1) {
      const found = await mail.messages(address);
      if (found.length >= total) return found[0];
      await delay(100);
    }
    return assert.fail(`No email number ${total} arrived for ${address}.`);
  };

  const amara = await operator("Super Admin", "Amara Okafor");
  const sam = await operator("Security Admin", "Sam Rivera");
  const reader = await operator("Read-only Admin", "Theo Marsh");
  const readOnly = await roleId("Read-only Admin");
  const superRole = await roleId("Super Admin");

  await t.test("AC-OPS-019: an invitation needs an allowed domain, a new address, a role and a name", async () => {
    const body = { name: "Iris Calloway", email: "iris@folio.test", roleId: readOnly };
    const invite = (more, who = amara) => who.call("POST", "operators", { body: { ...body, ...more } });
    for (const email of ["iris@gmail.example", "iris@sub.folio.test", "iris@folio.test.evil.example", "iris@xfolio.test"]) {
      const refused = await invite({ email });
      assert.equal(refused.status, 400, email);
      assert.match(refused.body.error.details.email, /Only @folio\.test, @ops\.folio\.test/);
    }
    for (const [field, value] of [["name", ""], ["name", "x".repeat(81)], ["name", "a\u0007"], ["email", "nonsense"], ["email", ""], ["roleId", ""], ["roleId", "1"], ["roleId", randomUUID()]]) {
      const refused = await invite({ [field]: value });
      assert.deepEqual([refused.status, Object.keys(refused.body.error.details)], [400, [field]], `${field}: ${value}`);
    }
    for (const wrong of [{}, { name: body.name, email: body.email }, { ...body, status: "ACTIVE" }]) assert.equal((await amara.call("POST", "operators", { body: wrong })).status, 400);
    for (const email of [reader.email, reader.email.toUpperCase()]) {
      const taken = await invite({ email });
      assert.deepEqual([taken.status, taken.code], [409, "EMAIL_IN_USE"]);
    }
    assert.equal(await count("select count(*) from outbox_events where type = 'operator-console.operator-invited'"), 0, "a refused invitation sends nothing");
    // Two people invite the same address at the same moment.
    const both = await Promise.all([invite({ email: "Iris@OPS.folio.test" }), invite({ email: "iris@ops.folio.test", name: "Iris C" })]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    const created = both.find((r) => r.status === 201).body.data;
    assert.deepEqual([created.status, created.email, created.codeSet, created.sessions, created.lastActiveAt, created.invitationExpiresAt], ["INVITED", "iris@ops.folio.test", false, 0, null, null]);
    const again = await invite({ email: "iris@ops.folio.test" });
    assert.equal(again.code, "EMAIL_IN_USE", "someone invited counts as well");
    const [logged] = await entries("action = 'operator.invite' and result = 'SUCCESS'");
    assert.deepEqual([logged.operator_id, logged.resource_id, logged.after], [amara.id, created.id, { role: "Read-only Admin", status: "INVITED" }]);
    assert.ok((await entries("action = 'operator.invite' and result = 'FAILURE'")).length > 0);
  });

  await t.test("AC-OPS-019: the emailed link works once, for 72 hours, and a new one replaces it", async () => {
    const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 100 });
    cleanup.push(() => worker.close());
    const iris = (await admin.query("select id from operators where email = 'iris@ops.folio.test'")).rows[0].id;
    const newest = async (total) => /http:\/\/127\.0\.0\.1:3003\/accept-invitation#token=([A-Za-z0-9_-]{43})/.exec((await newestMail("iris@ops.folio.test", total)).Text)[1];
    const first = await newest(1);
    const { rows: [token] } = await admin.query("select extract(epoch from expires_at - created_at)::int as life from operator_tokens where operator_id = $1", [iris]);
    assert.equal(token.life, 72 * 3600);
    assert.ok((await get(sam, iris)).invitationExpiresAt);
    const resend = (who, id) => who.call("POST", "operators/{operatorId}/resend-invitation", { path: `operators/${id}/resend-invitation` });
    assert.equal((await resend(amara, iris)).status, 204);
    const second = await newest(2);
    await liftLimits();
    const client = await browser();
    assert.equal((await client.call("POST", "accept-invitation", { body: { token: first, password: PASSWORD } })).code, "LINK_INVALID");
    // Too old, then in time.
    const wind = (by) => admin.query(`update operator_tokens set created_at = created_at - interval '80 hours' * $2, expires_at = expires_at - interval '80 hours' * $2 where operator_id = $1 and consumed_at is null`, [iris, by]);
    await wind(1);
    assert.equal((await client.call("POST", "accept-invitation", { body: { token: second, password: PASSWORD } })).code, "LINK_INVALID");
    await wind(-1);
    const accepted = await accept(second);
    assert.deepEqual([accepted.me.id, accepted.me.role], [iris, "Read-only Admin"]);
    assert.equal((await client.call("POST", "accept-invitation", { body: { token: second, password: PASSWORD } })).code, "LINK_INVALID");
    assert.equal((await resend(amara, iris)).code, "INVITATION_NOT_PENDING");
    assert.equal((await resend(amara, randomUUID())).status, 404);
  });

  await t.test("AC-OPS-021: nobody changes their own role or status, and nobody gives a permission they lack", async () => {
    for (const [what, more] of [["role", { roleId: readOnly }], ["suspend"], ["restore"], ["unlock"], ["reset-code"]]) {
      const refused = await actNow(amara, amara.id, what, more);
      assert.deepEqual([refused.status, refused.code], [403, "OPERATOR_FORBIDDEN"], what);
    }
    assert.deepEqual([(await row(amara.id)).role, (await row(amara.id)).status], ["Super Admin", "ACTIVE"]);
    // Sam may manage administrators but lacks, among others, billing.view.
    const refused = [
      await sam.call("POST", "operators", { body: { name: "Mole", email: "mole@folio.test", roleId: superRole } }),
      await sam.call("POST", "operators", { body: { name: "Mole", email: "mole@folio.test", roleId: readOnly } }),
      await actNow(sam, reader.id, "role", { roleId: superRole }),
      await sam.call("POST", "operator-roles", { body: { name: "Money", description: "For a test", permissions: ["audit.view", "billing.refund"] } }),
    ];
    for (const answer of refused) assert.deepEqual([answer.status, answer.code], [403, "OPERATOR_FORBIDDEN"]);
    assert.match(refused[3].body.error.message, /billing\.view, billing\.refund/);
    assert.equal(await count("select count(*) from operators where email = 'mole@folio.test'"), 0);
    // What they hold themselves, they may give.
    const given = await sam.call("POST", "operators", { body: { name: "Kim Doe", email: "kim@folio.test", roleId: await roleId("Security Admin") } });
    assert.equal(given.status, 201);
    const denied = await entries("result = 'DENIED' and action <> 'access.deny'");
    assert.equal(denied.length, 9, "each is in the log as denied");
    assert.ok(denied.every((e) => e.details.errorCode === "OPERATOR_FORBIDDEN"));
    // A role without the permission gets no further than the guard.
    assert.equal((await actNow(reader, sam.id, "suspend")).code, "OPERATOR_FORBIDDEN");
  });

  await t.test("a change of role needs a reason and the current version, and works on the next request", async () => {
    const dev = await operator("Support Admin", "Devon Ashby");
    const { version } = await row(dev.id);
    const role = (body) => act(amara, dev.id, "role", body);
    for (const [body, field] of [
      [{ version, roleId: readOnly }, "reason"], [{ version, roleId: readOnly, reason: "Too short" }, "reason"], [{ version, roleId: readOnly, reason: `   ${"x".repeat(9)}   ` }, "reason"],
      [{ version, roleId: readOnly, reason: "x".repeat(501) }, "reason"], [{ version, roleId: randomUUID(), reason: REASON }, "roleId"], [{ version, roleId: await roleId("Support Admin"), reason: REASON }, "roleId"], [{ roleId: readOnly, reason: REASON }, "version"],
    ]) {
      const refused = await role(body);
      assert.deepEqual([refused.status, Object.keys(refused.body.error.details)], [400, [field]], JSON.stringify(body).slice(0, 90));
    }
    assert.equal((await role({ version: version + 1, roleId: readOnly, reason: REASON })).code, "VERSION_CONFLICT");
    assert.equal((await dev.call("GET", "operators")).status, 403);
    const race = await Promise.all([readOnly, await roleId("Billing Admin")].map((id) => role({ version, roleId: id, reason: REASON })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    if ((await row(dev.id)).role !== "Read-only Admin") await actNow(amara, dev.id, "role", { roleId: readOnly });
    assert.equal((await dev.call("GET", "operators")).status, 200, "the session stays and has the new rights");
    const [entry] = (await entries("action = 'operator.change-role' and result = 'SUCCESS' and resource_id = $1", [dev.id])).slice(-1);
    assert.deepEqual([entry.after.role, entry.reason, entry.operator_name], ["Read-only Admin", REASON, "Amara Okafor"]);
    assert.equal((await act(amara, randomUUID(), "role", { version: 1, roleId: readOnly, reason: REASON })).status, 404);
  });

  await t.test("AC-OPS-022: a suspension needs a reason, ends sessions and links, and is undone by a restore", async () => {
    const noor = await operator("Support Admin", "Noor Haddad");
    const { version } = await row(noor.id);
    await admin.query("insert into operator_tokens (operator_id, kind, token_hash, expires_at) values ($1, 'RESET', encode(sha256($2::bytea), 'hex'), now() + interval '20 minutes')", [noor.id, "r".repeat(43)]);
    for (const body of [{ version }, { version, reason: "" }, { version, reason: "Too short" }]) assert.equal((await act(sam, noor.id, "suspend", body)).status, 400);
    assert.equal((await noor.call("GET", "me")).status, 200, "a refusal changes nothing");
    const suspended = await act(sam, noor.id, "suspend", { version, reason: REASON });
    assert.deepEqual([suspended.status, suspended.body.data.status, suspended.body.data.sessions], [200, "SUSPENDED", 0]);
    assert.equal((await noor.call("GET", "me")).status, 401);
    assert.equal((await signIn(noor)).first.status, 401);
    assert.equal((await actNow(sam, noor.id, "suspend")).code, "INVALID_TRANSITION");
    assert.equal((await actNow(sam, noor.id, "restore")).body.data.status, "ACTIVE");
    assert.equal((await noor.call("GET", "me")).status, 401, "the ended session does not come back");
    assert.equal((await (await browser()).call("POST", "reset-password", { body: { token: "r".repeat(43), password: PASSWORD } })).code, "LINK_INVALID", "nor does the link");
    assert.equal((await signIn(noor)).first.body.data.step, "code");
    assert.equal((await actNow(sam, noor.id, "restore")).code, "INVALID_TRANSITION");
    // Someone who never accepted: suspended, then invited again, with the old link dead.
    const kim = (await admin.query("select id from operators where email = 'kim@folio.test'")).rows[0].id;
    await newestMail("kim@folio.test", 1);
    assert.equal((await actNow(sam, kim, "suspend")).status, 200);
    assert.equal(await count(`select count(*) from operator_tokens where operator_id = '${kim}' and consumed_at is null`), 0);
    assert.equal((await sam.call("POST", "operators/{operatorId}/resend-invitation", { path: `operators/${kim}/resend-invitation` })).code, "INVITATION_NOT_PENDING");
    assert.equal((await actNow(sam, kim, "restore")).body.data.status, "INVITED");
    const logged = await entries("action in ('operator.suspend', 'operator.restore') and result = 'SUCCESS'");
    assert.deepEqual(logged.map((e) => [e.before.status, e.after.status, e.reason]), [["ACTIVE", "SUSPENDED", REASON], ["SUSPENDED", "ACTIVE", REASON], ["INVITED", "SUSPENDED", REASON], ["SUSPENDED", "INVITED", REASON]]);
  });

  await t.test("AC-OPS-022: a reset of the code ends the sessions, tells its owner, and the next sign-in enrols a new one", async () => {
    const ravi = await operator("Operations Admin", "Ravi Menon");
    const { version } = await row(ravi.id);
    assert.equal((await act(sam, ravi.id, "reset-code", { version })).status, 400);
    const done = await act(sam, ravi.id, "reset-code", { version, reason: "Called back on the number on file" });
    assert.deepEqual([done.status, done.body.data.codeSet, done.body.data.sessions], [200, false, 0]);
    assert.equal((await ravi.call("GET", "me")).status, 401);
    assert.equal((await row(ravi.id)).totp_ciphertext, null);
    const again = await actNow(sam, ravi.id, "reset-code");
    assert.deepEqual([again.status, again.code], [409, "CODE_NOT_SET"]);
    const { client, first } = await signIn(ravi);
    assert.equal(first.body.data.step, "enrol");
    const { secret } = (await client.call("POST", "enrol")).body.data;
    assert.notEqual(secret, ravi.secret);
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(secret) } })).status, 200);
    const [entry] = await entries("action = 'operator.reset-code' and result = 'SUCCESS'");
    assert.deepEqual([entry.reason, entry.after, entry.resource_id], ["Called back on the number on file", { totp: "changed" }, ravi.id]);
    const { Subject, Text } = await newestMail(ravi.email, 1);
    assert.match(Subject, /authenticator was removed/);
    assert.ok(!Text.includes("token="), "a notice carries no secret");
  });

  await t.test("only a Super Admin unlocks, and only what is locked", async () => {
    await admin.query("update operators set locked_at = now(), failed_count = 8 where id = $1", [reader.id]);
    assert.equal((await get(sam, reader.id)).locked, true);
    assert.equal((await signIn(reader)).first.status, 401);
    assert.equal((await actNow(sam, reader.id, "unlock")).code, "OPERATOR_FORBIDDEN");
    const opened = await actNow(amara, reader.id, "unlock");
    assert.deepEqual([opened.status, opened.body.data.locked, (await row(reader.id)).failed_count], [200, false, 0]);
    assert.equal((await signIn(reader)).first.status, 200);
    assert.equal((await actNow(amara, reader.id, "unlock")).code, "INVALID_TRANSITION");
  });

  await t.test("AC-OPS-021: only a Super Admin suspends a Super Admin, changes their role or resets their code", async () => {
    // Every permission there is does not make a Super Admin.
    await admin.query("insert into operator_roles (name, description, permissions) values ('Everything', 'For this test', $1)", [operatorPermissions]);
    const all = await operator("Everything", "Ola Berg");
    const boss = await operator("Super Admin", "Bo Lind");
    const invited = (await amara.call("POST", "operators", { body: { name: "Una Vale", email: "una@folio.test", roleId: superRole } })).body.data;
    const changes = [["role", { roleId: readOnly }], ["role", { roleId: superRole }], ["suspend"], ["reset-code"]];
    const before = [await row(boss.id), await row(invited.id)];
    const refusals = async () => (await entries("result = 'DENIED' and action in ('operator.change-role', 'operator.suspend', 'operator.reset-code')")).length;
    const logged = await refusals();
    for (const who of [sam, all]) {
      for (const target of [boss, invited]) {
        for (const [what, more] of changes) {
          const refused = await actNow(who, target.id, what, more);
          assert.deepEqual([refused.status, refused.code], [403, "OPERATOR_FORBIDDEN"], what);
          assert.match(refused.body.error.message, /Only a Super Admin/);
        }
      }
    }
    assert.deepEqual([await row(boss.id), await row(invited.id)], before, "nothing changed");
    assert.equal((await refusals()) - logged, 16, "each is in the log as denied");
    assert.equal((await boss.call("GET", "me")).status, 200, "their session goes on");
    // Nor do they make a Super Admin, by invitation or by a change of role; every other role they may give.
    const pat = await operator("Support Admin", "Pat Moss");
    const ally = { name: "Lee Ally", email: "ally@folio.test" };
    for (const refused of [await all.call("POST", "operators", { body: { ...ally, roleId: superRole } }), await actNow(all, pat.id, "role", { roleId: superRole })]) {
      assert.deepEqual([refused.status, refused.code], [403, "OPERATOR_FORBIDDEN"]);
      assert.match(refused.body.error.message, /Only a Super Admin can give/);
    }
    assert.equal(await count("select count(*) from operators where email = 'ally@folio.test'"), 0);
    assert.equal((await row(pat.id)).role, "Support Admin");
    assert.equal((await entries("result = 'DENIED' and operator_id = $1 and (action = 'operator.invite' or details->>'operatorId' = $2)", [all.id, pat.id])).length, 2, "both are in the log as denied");
    assert.equal((await actNow(all, pat.id, "role", { roleId: await roleId("Security Admin") })).status, 200);
    assert.equal((await actNow(amara, pat.id, "role", { roleId: superRole })).status, 200, "a Super Admin gives the role");
    assert.equal((await actNow(amara, pat.id, "suspend")).status, 200);
    // Others are managed as before, and a Super Admin does all three to another one.
    const zoe = await operator("Support Admin", "Zoe Hart");
    for (const [what, more] of [["role", { roleId: readOnly }], ["reset-code"], ["suspend"]]) assert.equal((await actNow(all, zoe.id, what, more)).status, 200, what);
    for (const [what, more] of [["reset-code"], ["suspend"], ["role", { roleId: readOnly }]]) assert.equal((await actNow(amara, boss.id, what, more)).status, 200, what);
    assert.equal((await actNow(sam, boss.id, "restore")).status, 200, "without the role they are like anyone else");
    // The rights of the caller count at the moment of the change.
    const [nia, max] = [await operator("Super Admin", "Nia"), await operator("Super Admin", "Max")];
    await actNow(amara, nia.id, "role", { roleId: await roleId("Everything") });
    assert.equal((await actNow(nia, max.id, "suspend")).code, "OPERATOR_FORBIDDEN");
    for (const { id } of [max, invited]) assert.equal((await actNow(amara, id, "suspend")).status, 200);
  });

  await t.test("AC-OPS-020: the last Super Admin stays, also when two suspend each other at the same moment", async () => {
    for (let round = 0; round < 3; round += 1) {
      const bea = await operator("Super Admin", `Bea ${round}`);
      const cy = await operator("Super Admin", `Cy ${round}`);
      await admin.query("update operators set status = 'SUSPENDED' where id = $1", [amara.id]);
      const [b, c] = [await row(bea.id), await row(cy.id)];
      const answers = await Promise.all([act(bea, cy.id, "suspend", { version: c.version, reason: REASON }), act(cy, bea.id, "suspend", { version: b.version, reason: REASON })]);
      assert.equal(answers.filter((a) => a.status === 200).length, 1, JSON.stringify(answers.map((a) => a.body)));
      assert.equal(await count("select count(*) from operators o join operator_roles r on r.id = o.role_id where r.name = 'Super Admin' and o.status = 'ACTIVE'"), 1);
      const left = answers[0].status === 200 ? bea : cy;
      for (const [what, more] of [["suspend"], ["role", { roleId: await roleId("Security Admin") }]]) {
        const last = await actNow(sam, left.id, what, more);
        assert.deepEqual([last.status, last.code], [403, "OPERATOR_FORBIDDEN"], what);
      }
      // Another one who is locked cannot sign in, and so does not count, not even while their session is still open.
      await admin.query("update operators set status = 'ACTIVE', locked_at = now() where id = $1", [amara.id]);
      for (const [what, more] of [["suspend"], ["role", { roleId: await roleId("Security Admin") }]]) {
        const last = await actNow(amara, left.id, what, more);
        assert.deepEqual([last.status, last.code], [409, "LAST_SUPER_ADMIN"], what);
      }
      await admin.query("update operators set locked_at = null where id = $1", [amara.id]);
      assert.equal((await actNow(amara, left.id, "suspend")).status, 200);
    }
    // Two give each other a smaller role at once.
    const [dot, eve] = [await operator("Super Admin", "Dot"), await operator("Super Admin", "Eve")];
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [amara.id]);
    const swap = await Promise.all([actNow(dot, eve.id, "role", { roleId: readOnly }), actNow(eve, dot.id, "role", { roleId: readOnly })]);
    assert.equal(swap.filter((a) => a.status === 200).length, 1);
    await admin.query("update operators set status = 'ACTIVE' where id = $1", [amara.id]);
  });

  await t.test("AC-OPS-023: a custom role needs a free name, a description and a permission", async () => {
    await signIn(amara).then(async ({ client }) => {
      assert.equal((await client.call("POST", "verify", { body: { code: codeFor(amara.secret) } })).status, 200);
      amara.call = client.call;
    });
    const role = { name: "Night shift", description: "Watches the system at night", permissions: ["operations.manage", "audit.view"] };
    const create = (more = {}) => amara.call("POST", "operator-roles", { body: { ...role, ...more } });
    for (const [field, value] of [["permissions", []], ["permissions", ["leads.view"]], ["permissions", "audit.view"], ["name", ""], ["name", "x".repeat(41)], ["description", " "], ["description", "x".repeat(121)]]) {
      const refused = await create({ [field]: value });
      assert.equal(refused.status, 400, `${field}: ${value}`);
      assert.ok(Object.keys(refused.body.error.details).every((name) => name.startsWith(field)));
    }
    assert.equal((await create({ builtIn: true })).status, 400);
    const made = await create();
    assert.equal(made.status, 201);
    const { id, permissions, version, holders, builtIn } = made.body.data;
    assert.deepEqual([permissions, holders, builtIn], [["operations.view", "operations.manage", "audit.view"], 0, false], "manage brings its view");
    for (const name of ["Night shift", " NIGHT SHIFT ", "super admin"]) assert.deepEqual([(await create({ name })).code], ["DUPLICATE_NAME"], name);
    const twins = await Promise.all([create({ name: "Twin" }), create({ name: "TWIN" })]);
    assert.deepEqual(twins.map((r) => r.status).sort(), [201, 409]);

    const update = (target, body, who = amara) => who.call("PUT", "operator-roles/{roleId}", { path: `operator-roles/${target}`, body });
    const remove = (target, who = amara) => who.call("DELETE", "operator-roles/{roleId}", { path: `operator-roles/${target}` });
    for (const name of ["Super Admin", "Read-only Admin"]) {
      const target = await roleId(name);
      assert.equal((await update(target, { version: 1, ...role, name: "Other" })).code, "ROLE_BUILT_IN");
      assert.equal((await remove(target)).code, "ROLE_BUILT_IN");
    }
    assert.equal((await update(id, { version: version + 1, ...role })).code, "VERSION_CONFLICT");
    assert.equal((await update(id, { version, ...role, name: "Twin" })).code, "DUPLICATE_NAME");
    assert.equal((await update(randomUUID(), { version, ...role })).status, 404);
    assert.equal((await update(id, { version, ...role })).body.data.version, version, "nothing new changes nothing");

    // A holder follows the change of the role at once; the role cannot go while anyone has it, a suspended one included.
    await admin.query("update operators set status = 'ACTIVE', role_id = $1 where id = $2", [id, reader.id]);
    await forgetCodes();
    const { client: held } = await signIn(reader);
    assert.equal((await held.call("POST", "verify", { body: { code: codeFor(reader.secret) } })).status, 200);
    assert.equal((await held.call("GET", "audit")).status, 200);
    const less = await update(id, { version, ...role, permissions: ["operations.view"] });
    assert.deepEqual([less.body.data.holders, less.body.data.permissions], [1, ["operations.view"]]);
    assert.equal((await held.call("GET", "audit")).status, 403);
    assert.equal((await remove(id)).code, "ROLE_IN_USE");
    await actNow(amara, reader.id, "suspend");
    assert.equal((await remove(id)).code, "ROLE_IN_USE");
    // A caller may keep, but not add, what they lack themselves.
    const wide = (await create({ name: "Wide", permissions: ["billing.view", "audit.view"] })).body.data;
    const kept = { version: wide.version, name: "Wide", description: "Narrower now", permissions: ["billing.view"] };
    assert.equal((await update(wide.id, { ...kept, permissions: ["billing.view", "coupons.view"] }, sam)).code, "OPERATOR_FORBIDDEN");
    assert.equal((await update(wide.id, kept, sam)).status, 200);
    // Deleting a role while somebody gets it: one of the two happens, never both.
    const [gone, taken] = await Promise.all([remove(wide.id), actNow(amara, reader.id, "role", { roleId: wide.id })]);
    assert.ok((gone.status === 204 && taken.status === 400) || (gone.code === "ROLE_IN_USE" && taken.status === 200), `${gone.status} ${taken.status}`);
    if (taken.status === 400) await actNow(amara, reader.id, "role", { roleId: readOnly });
    assert.equal((await remove(id)).status, 204);
    assert.equal((await remove(id)).status, 404);
    const logged = await entries("resource_type = 'role' and resource_id = $1 and result = 'SUCCESS'", [id]);
    assert.deepEqual(logged.map((e) => e.action), ["role.create", "role.update", "role.delete"]);
    assert.deepEqual(logged[1].before.permissions, permissions);
    assert.deepEqual(logged[1].after.permissions, ["operations.view"]);
  });

  await t.test("administrators are listed, filtered, sorted, counted and exported", async () => {
    await liftLimits();
    const list = async (query = "", who = sam) => {
      const answer = await who.call("GET", "operators", { path: `operators?${query}` });
      assert.equal(answer.status, 200, query);
      return answer.body;
    };
    const total = await count("select count(*) from operators");
    const all = await list("limit=100");
    assert.deepEqual([all.total, all.data.length, all.more], [total, total, false]);
    assert.ok(!/hash|totp|secret|cipher/i.test(JSON.stringify(all)), "no secret and no name of one");
    const active = all.data.map((o) => o.lastActiveAt);
    const first = active.indexOf(null);
    assert.ok(first < 0 || active.slice(first).every((at) => at === null), "never active comes last");
    assert.deepEqual(active.filter(Boolean), active.filter(Boolean).sort().reverse());
    const names = (await list("limit=100&sort=name")).data.map((o) => o.name.toLowerCase());
    assert.deepEqual((await list("limit=100&sort=-name")).data.map((o) => o.name.toLowerCase()).sort(), [...names].sort());
    assert.equal(names[0], "amara okafor");
    const pages = [...(await list("limit=3&sort=name")).data, ...(await list("limit=3&page=2&sort=name")).data];
    assert.equal(new Set(pages.map((o) => o.id)).size, 6);
    assert.deepEqual((await list("search=SAM%20riv")).data.map((o) => o.id), [sam.id]);
    assert.equal((await list(`search=${encodeURIComponent(sam.email)}`)).total, 1);
    for (const nothing of ["%25", "_", "nobody"]) assert.equal((await list(`search=${nothing}`)).total, 0, nothing);
    const invited = await list("status=INVITED");
    assert.ok(invited.total > 0 && invited.data.every((o) => o.status === "INVITED"));
    const supers = await list(`roleId=${superRole}&status=ACTIVE,SUSPENDED&limit=100`);
    assert.ok(supers.data.every((o) => o.role.name === "Super Admin" && o.status !== "INVITED"));
    for (const wrong of ["status=LOCKED", "status=", "roleId=1", "sort=email", "limit=0", "limit=101", "page=0", "search=", "who=me"]) assert.equal((await sam.call("GET", "operators", { path: `operators?${wrong}` })).status, 400, wrong);
    for (const [id, status] of [[randomUUID(), 404], ["1", 400]]) assert.equal((await sam.call("GET", "operators/{operatorId}", { path: `operators/${id}` })).status, status);
    const one = await get(sam, sam.id);
    assert.deepEqual([one.permissions, one.role.name], [sam.me.permissions, "Security Admin"]);

    const { data: counts } = (await sam.call("GET", "operators-summary")).body;
    const people = (await list("limit=100")).data;
    const of = (test) => people.filter(test).length;
    assert.deepEqual(counts, {
      active: of((o) => o.status === "ACTIVE"), invited: of((o) => o.status === "INVITED"), suspended: of((o) => o.status === "SUSPENDED"),
      activeSuperAdmins: of((o) => o.status === "ACTIVE" && o.role.name === "Super Admin"), activeWithoutCode: of((o) => o.status === "ACTIVE" && !o.codeSet),
      roles: await count("select count(*) from operator_roles"), sessions: people.reduce((sum, o) => sum + o.sessions, 0),
    });

    await admin.query("insert into operators (email, name, role_id) values ('formula@folio.test', '=1+1', $1)", [readOnly]);
    const file = await sam.call("GET", "operators/export", { path: "operators/export?status=INVITED&sort=name" });
    const lines = file.text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.deepEqual([file.status, lines.length - 1, file.headers.get("x-export-complete")], [200, await count("select count(*) from operators where status = 'INVITED'"), "true"]);
    assert.ok(lines.some((line) => line.startsWith("'=1+1,")));
    const [exported] = await entries("action = 'operator.export'");
    assert.deepEqual(exported.details, { rows: lines.length - 1, complete: true, filters: { status: ["INVITED"] } });
    assert.equal((await sam.call("GET", "operators/export", { path: "operators/export?page=1" })).status, 400);

    const roles = (await sam.call("GET", "operator-roles")).body.data;
    assert.equal(roles[0].name, "Super Admin");
    assert.deepEqual([roles.slice(0, 6).every((r) => r.builtIn), roles.slice(6).some((r) => r.builtIn), roles[0].permissions], [true, false, [...operatorPermissions]]);
    assert.equal((await sam.call("GET", "operator-roles/{roleId}", { path: `operator-roles/${randomUUID()}` })).status, 404);
    assert.equal((await sam.call("GET", "operator-roles/{roleId}", { path: `operator-roles/${superRole}` })).body.data.holders, await count(`select count(*) from operators where role_id = '${superRole}'`));
  });

  await t.test("all open sessions are listed, and ending one leaves the others", async () => {
    const pia = await operator("Support Admin", "Pia Lang");
    const quinn = await operator("Support Admin", "Quinn Ito");
    await admin.query(`insert into operator_sessions (operator_id, token_hash, created_at, expires_at, confirmed_at, last_seen_at) values
      ($1, repeat('a', 64), now(), now() + interval '1 hour', now(), now() - interval '2 days'), ($1, repeat('b', 64), now() - interval '9 hours', now() - interval '1 second', now(), now()), ($1, repeat('c', 64), now(), now() + interval '1 hour', null, now())`, [pia.id]);
    const list = async (query = "") => (await sam.call("GET", "operator-sessions", { path: `operator-sessions?${query}` })).body;
    const all = await list("limit=100");
    const { data: counts } = (await sam.call("GET", "operators-summary")).body;
    assert.deepEqual([all.total, all.data.length], [counts.sessions, counts.sessions]);
    assert.deepEqual(all.data.filter((s) => s.current).map((s) => s.operator.id), [sam.id]);
    const [mine] = (await list(`operatorId=${pia.id}`)).data;
    assert.equal((await list(`operatorId=${pia.id}`)).total, 1, "idle, old and half-open ones are not open");
    assert.deepEqual([mine.operator.name, mine.operator.role, mine.ip], ["Pia Lang", "Support Admin", "127.0.0.1"]);
    assert.equal((await list("search=quinn")).data[0].operator.id, quinn.id);
    assert.deepEqual((await list("limit=100&sort=seen")).data.map((s) => s.lastSeenAt), all.data.map((s) => s.lastSeenAt).reverse());
    const end = (who, id) => who.call("DELETE", "operator-sessions/{sessionId}", { path: `operator-sessions/${id}` });
    assert.equal((await end(pia, mine.id)).status, 403);
    assert.deepEqual([(await end(sam, mine.id)).status, (await end(sam, mine.id)).status], [204, 204]);
    assert.equal((await pia.call("GET", "me")).status, 401);
    assert.equal((await quinn.call("GET", "me")).status, 200);
    assert.equal((await end(sam, randomUUID())).status, 404);
    const logged = await entries("action = 'session.revoke' and resource_id = $1", [mine.id]);
    assert.deepEqual(logged.map((e) => [e.operator_id, e.resource_label, e.details]), [[sam.id, "Pia Lang", { operatorId: pia.id }]]);
  });

  await t.test("AC-OPS-024: filters of the log combine, an entry shows before and after, and no operation changes one", async () => {
    const find = async (query) => (await sam.call("GET", "audit", { path: `audit?${new URLSearchParams(query)}` })).body;
    const today = new Date().toISOString().slice(0, 10);
    const found = await find({ operatorId: sam.id, action: "operator.suspend,operator.restore", resourceType: "operator", result: "SUCCESS", search: "noor", from: today, to: today });
    assert.deepEqual(found.data.map((e) => e.action), ["operator.restore", "operator.suspend"]);
    const { data } = (await sam.call("GET", "audit/{entryId}", { path: `audit/${found.data[1].id}` })).body;
    assert.deepEqual([data.before, data.after, data.reason], [{ status: "ACTIVE" }, { status: "SUSPENDED" }, REASON]);
    const denied = await find({ operatorId: sam.id, action: "operator.suspend", result: "DENIED" });
    assert.deepEqual([denied.total, denied.data.every((e) => e.result === "DENIED" && e.action === "operator.suspend")], [5, true], "the Super Admins Sam tried to suspend");
    assert.equal((await find({ operatorId: sam.id, action: "operator.restore", result: "DENIED" })).total, 0);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) assert.equal((await sam.call(method, "audit/{entryId}", { path: `audit/${data.id}`, body: {}, contract: false })).status, 404, method);
    const { data: offered } = (await sam.call("GET", "audit-filters")).body;
    const used = await admin.query("select distinct action, resource_type from operator_audit_logs");
    assert.deepEqual(used.rows.filter((r) => !offered.actions.includes(r.action) || (r.resource_type && !offered.resourceTypes.includes(r.resource_type))), []);
  });

  await t.test("AC-OPS-010: without its log entry no change of an administrator or role happens", async () => {
    await admin.query("alter table operator_audit_logs add constraint broken check (action not in ('operator.suspend', 'role.create', 'operator.invite')) not valid");
    if ((await row(reader.id)).status !== "SUSPENDED") await admin.query("update operators set status = 'SUSPENDED' where id = $1", [reader.id]);
    const before = [await count("select count(*) from operators"), await count("select count(*) from operator_roles"), await count("select count(*) from outbox_events")];
    assert.equal((await actNow(sam, reader.id, "restore")).status, 200);
    assert.equal((await actNow(sam, reader.id, "suspend")).status, 503);
    assert.notEqual((await row(reader.id)).status, "SUSPENDED");
    assert.equal((await sam.call("POST", "operator-roles", { body: { name: "Never", description: "Not stored", permissions: ["audit.view"] } })).status, 503);
    assert.equal((await sam.call("POST", "operators", { body: { name: "Never", email: "never@folio.test", roleId: await roleId("Security Admin") } })).status, 503);
    assert.deepEqual([await count("select count(*) from operators"), await count("select count(*) from operator_roles"), await count("select count(*) from outbox_events")], before);
    await admin.query("alter table operator_audit_logs drop constraint broken");
  });
});
