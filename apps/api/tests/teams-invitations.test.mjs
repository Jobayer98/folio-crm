import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";
import { Database } from "../dist/platform/database.js";
import { maskEmail } from "../dist/tenancy/invitations.js";
import { recordScope } from "../dist/tenancy/scope.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  invitations: "/api/v1/workspaces/{workspaceId}/invitations",
  invitation: "/api/v1/workspaces/{workspaceId}/invitations/{invitationId}",
  resend: "/api/v1/workspaces/{workspaceId}/invitations/{invitationId}/resend",
  preview: "/api/v1/invitations/preview",
  accept: "/api/v1/invitations/accept",
  join: "/api/v1/invitations/join",
  teams: "/api/v1/workspaces/{workspaceId}/teams",
  team: "/api/v1/workspaces/{workspaceId}/teams/{teamId}",
  teamMember: "/api/v1/workspaces/{workspaceId}/teams/{teamId}/members/{membershipId}",
  membership: "/api/v1/workspaces/{workspaceId}/memberships/{membershipId}",
  me: "/api/v1/workspaces/{workspaceId}/me",
};
const digest = (value) => createHash("sha256").update(value).digest("hex");

// Integration: TC-TEN-006 (invitations), TC-TEN-007 (teams), TC-TEN-002 (scope), TC-TEN-004 (isolation),
// TC-TEN-008 (contract: every response is validated against the bundle by the client), TC-PLT-003 (lookup policy).
test("Teams, invitations and scope against PostgreSQL, Redis and Mailpit", async (t) => {
  const stack = await startStack(t, "folio_teams_invitations_test", { mail: true });
  const { admin, appRole, user, workspace, count, mail, redisCommand, cleanup, exec } = stack;
  // Everything the API logs while this suite runs, to prove no secret reaches a log line (AC-TEN-040).
  const logged = [];
  const originals = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originals[level] = console[level];
    console[level] = (...args) => {
      logged.push(args.map(String).join(" "));
      originals[level](...args);
    };
  }
  cleanup.push(() => Object.assign(console, originals));
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  process.env.WORKER_HEALTH_PORT = "0";
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 200 });
  cleanup.push(() => worker.close());
  const database = app.get(Database);
  const call = await client(await app.getUrl());
  const tokens = [];
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);
  const at = (template, values, rest = {}) => ({ path: path(template, values), ...rest });
  const audit = async (workspaceId, action) =>
    (await admin.query("select * from audit_logs where workspace_id = $1 and action = $2 order by occurred_at", [workspaceId, action])).rows;
  const invitation = async (id) => (await admin.query("select * from invitations where id = $1", [id])).rows[0];
  const invite = (ws, as, body) => call("POST", T.invitations, at(T.invitations, { workspaceId: ws }, { as, body }));
  const token = async (email, after = 0) => {
    const value = await mail.latestToken(email, { after });
    tokens.push(value);
    return value;
  };
  const preview = (as, value) => call("POST", T.preview, { as, body: { token: value } });
  const accept = (as, value) => call("POST", T.accept, { as, body: { token: value } });
  // The scope is opaque: read it back as the workspace's memberships it allows, which is the whole of its meaning.
  const scopeOf = (actor) =>
    database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const scope = await recordScope(tx, actor, "contacts.read");
      if (scope.all) return { all: true };
      const { rows } = await admin.query("select id from workspace_memberships where workspace_id = $1", [actor.workspaceId]);
      return { all: false, membershipIds: rows.map((row) => row.id).filter((id) => scope.allows(id)).sort() };
    });

  // TC-TEN-006: AC-TEN-032, 035, 036, 031, 033.
  await t.test("TC-TEN-006 issue, deliver, preview and accept an invitation", async () => {
    const owner = await user("Olga Owner");
    const adminUser = await user("Ada Admin");
    const manager = await user("Max Manager");
    const rep = await user("Rae Rep");
    const invitee = await user("Ivy Invitee");
    const stranger = await user("Bo Stranger");
    const ws = await workspace("Invite Co", [
      { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" },
      { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    ]);
    const [, adminId] = ws.memberships;

    // AC-TEN-032: an Admin invites as Rep; one Pending invitation, one audit entry, an email at the catcher.
    const created = await invite(ws.id, adminUser, { email: `  ${invitee.email.toUpperCase()} `, role: "REP" });
    assert.equal(created.status, 201);
    assert.equal(created.body.data.email, invitee.email);
    assert.deepEqual(
      [created.body.data.role, created.body.data.expired, created.body.data.invitedByName, created.body.data.invitedByMembershipId],
      ["REP", false, "Ada Admin", adminId],
    );
    const days = (Date.parse(created.body.data.expiresAt) - Date.parse(created.body.data.createdAt)) / 86_400_000;
    assert.ok(Math.abs(days - 7) < 0.001, "expires 7 days after issue");
    assert.equal(await count("select count(*) from invitations where workspace_id = $1 and status = 'PENDING'", [ws.id]), 1);
    const [issued] = await audit(ws.id, "invitation.issued");
    assert.deepEqual(issued.changes, { email: invitee.email, role: "REP", replaced: false });
    assert.equal(issued.actor_membership_id, adminId);
    const secret = await token(invitee.email);
    const stored = await invitation(created.body.data.invitationId);
    assert.equal(stored.token_hash, digest(secret), "only the SHA-256 hash is stored");
    const [message] = await mail.messages(invitee.email);
    assert.match(message.Text, /Ada Admin invited you to join the workspace "Invite Co" on Folio CRM as a Rep/);

    // AC-TEN-035: Owner is never offered (400); only the Owner role invites as Admin (403). Nothing is created.
    for (const as of [owner, adminUser]) {
      const res = await invite(ws.id, as, { email: "nobody.owner@example.test", role: "OWNER" });
      assert.equal(res.status, 400);
    }
    const adminAsAdmin = await invite(ws.id, adminUser, { email: "new.admin@example.test", role: "ADMIN" });
    assert.deepEqual([adminAsAdmin.status, adminAsAdmin.body.error.code], [403, "FORBIDDEN"]);
    assert.equal(await count("select count(*) from invitations where email in ('nobody.owner@example.test', 'new.admin@example.test')"), 0);
    assert.equal((await invite(ws.id, owner, { email: "new.admin@example.test", role: "ADMIN" })).status, 201);
    // Managers and Reps cannot invite or list (BR-TEN-014, AC-TEN-019).
    for (const as of [manager, rep]) {
      assert.equal((await invite(ws.id, as, { email: "x@example.test", role: "REP" })).status, 403);
      assert.equal((await call("GET", T.invitations, at(T.invitations, { workspaceId: ws.id }, { as }))).status, 403);
    }
    // Input rules.
    for (const body of [{ email: "not-an-email", role: "REP" }, { email: "a@example.test" }, { email: "a@example.test", role: "REP", workspaceId: ws.id }]) {
      assert.equal((await invite(ws.id, owner, body)).status, 400, JSON.stringify(body));
    }

    // AC-TEN-036: an Active member's address, in any case, is refused.
    const member = await invite(ws.id, owner, { email: rep.email.toUpperCase(), role: "MANAGER" });
    assert.deepEqual([member.status, member.body.error.code], [409, "ALREADY_MEMBER"]);

    // AC-TEN-031: a different verified address cannot preview or accept; the invitation stays Pending.
    for (const action of [preview, accept]) {
      const res = await action(stranger, secret);
      assert.deepEqual([res.status, res.body.error.code], [403, "INVITATION_EMAIL_MISMATCH"]);
      assert.equal(res.body.error.details.email, maskEmail(invitee.email));
      assert.match(res.body.error.details.email, /^i\*\*\*@example\.test$/);
    }
    assert.equal(await count("select count(*) from workspace_memberships where user_id = $1", [stranger.id]), 0);
    assert.equal((await invitation(created.body.data.invitationId)).status, "PENDING");

    // US-TEN-005: the invitee sees which workspace, which role and who invited them.
    const shown = await preview(invitee, secret);
    assert.equal(shown.status, 200);
    assert.deepEqual(shown.body.data, { workspaceName: "Invite Co", role: "REP", invitedByName: "Ada Admin", email: invitee.email, hasAccount: true });

    // AC-TEN-033: two concurrent accepts create one membership; a later accept with the same link is 400.
    const both = await Promise.all([accept(invitee, secret), accept(invitee, secret)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
    const winner = both.find((r) => r.status === 200).body.data;
    const loser = both.find((r) => r.status === 400).body.error;
    assert.equal(loser.code, "INVITATION_INVALID");
    assert.equal(winner.workspaceId, ws.id);
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and user_id = $2", [ws.id, invitee.id]), 1);
    const consumed = await invitation(created.body.data.invitationId);
    assert.deepEqual([consumed.status, consumed.accepted_membership_id], ["ACCEPTED", winner.membershipId]);
    const [accepted] = await audit(ws.id, "invitation.accepted");
    assert.equal(accepted.actor_membership_id, winner.membershipId);
    assert.deepEqual(accepted.changes, {
      status: { old: "PENDING", new: "ACCEPTED" }, membershipId: winner.membershipId, role: "REP", reactivated: false,
    });
    const again = await accept(invitee, secret);
    assert.deepEqual([again.status, again.body.error.code], [400, "INVITATION_INVALID"]);
    assert.equal((await preview(invitee, secret)).status, 400);
    const me = await call("GET", T.me, at(T.me, { workspaceId: ws.id }, { as: invitee }));
    assert.deepEqual([me.status, me.body.data.role, me.body.data.membershipId], [200, "REP", winner.membershipId]);

    // Unknown and malformed links, and signed-out callers.
    assert.equal((await preview(invitee, "A".repeat(43))).body.error.code, "INVITATION_INVALID");
    assert.equal((await preview(invitee, "short")).body.error.code, "INVALID_INPUT");
    assert.equal((await call("POST", T.accept, { body: { token: secret } })).status, 401);
    // A link that is used up answers nothing without a session either.
    assert.equal((await call("POST", T.preview, { body: { token: secret } })).body.error.code, "INVITATION_INVALID");
  });

  await t.test("an invited person with no account sees the invitation and joins from the link", async () => {
    const owner = await user("Jo Owner");
    const known = await user("Kim Known");
    const ws = await workspace("Join Co", [{ user: owner, role: "OWNER" }]);
    const email = "new.hire@example.test";
    const password = "a long enough password";
    const look = (value) => call("POST", T.preview, { body: { token: value } });
    const join = (body) => call("POST", T.join, { body });
    const accounts = () => count("select count(*) from users where normalized_email = $1", [email]);

    // Someone registered this address but never verified it: their password must not survive the join.
    await admin.query("insert into users (normalized_email, name, password_hash) values ($1, 'Squatter', $2)", [email, "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA"]);
    const created = await invite(ws.id, owner, { email, role: "MANAGER" });
    const secret = await token(email);
    const shown = await look(secret);
    assert.equal(shown.status, 200);
    assert.deepEqual(shown.body.data, { workspaceName: "Join Co", role: "MANAGER", invitedByName: "Jo Owner", email, hasAccount: false });

    // Bad input and forged requests change nothing.
    for (const body of [
      { token: secret, name: "", password },
      { token: secret, name: "New Hire", password: "short" },
      { token: secret, name: "New Hire" },
      { token: secret, name: "New Hire", password, email: "other@example.test" },
    ]) assert.equal((await join(body)).body.error.code, "INVALID_INPUT", JSON.stringify(Object.keys(body)));
    for (const headers of [{ "X-CSRF-Token": "wrong" }, { Origin: "https://evil.example" }]) {
      assert.equal((await call("POST", T.join, { body: { token: secret, name: "New Hire", password }, headers })).status, 403);
    }
    assert.equal((await join({ token: "A".repeat(43), name: "New Hire", password })).body.error.code, "INVITATION_INVALID");
    assert.equal((await invitation(created.body.data.invitationId)).status, "PENDING");

    // Two submissions at once: one joins, one finds the link used.
    const both = await Promise.all([1, 2].map(() => join({ token: secret, name: "New Hire", password })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
    const { rows } = await admin.query("select name, password_hash, verified_at from users where normalized_email = $1", [email]);
    assert.deepEqual([rows.length, rows[0].name], [1, "New Hire"]);
    assert.ok(rows[0].verified_at && rows[0].password_hash.startsWith("$argon2id$"));
    const joined = both.find((r) => r.status === 200).body.data;
    assert.equal(joined.workspaceId, ws.id);
    assert.equal(await count("select count(*) from workspace_memberships where id = $1 and role = 'MANAGER' and status = 'ACTIVE'", [joined.membershipId]), 1);
    assert.equal((await audit(ws.id, "invitation.accepted")).length, 1);
    assert.equal((await call("POST", "/api/v1/auth/login", { body: { email, password } })).status, 200);
    assert.equal((await look(secret)).body.error.code, "INVITATION_INVALID");
    assert.equal(await accounts(), 1);

    // A verified account is never touched: it is told to sign in.
    await invite(ws.id, owner, { email: known.email, role: "REP" });
    const theirs = await token(known.email);
    assert.equal((await look(theirs)).body.data.hasAccount, true);
    const before = (await admin.query("select name, password_hash from users where id = $1", [known.id])).rows[0];
    const refused = await join({ token: theirs, name: "Intruder", password });
    assert.deepEqual([refused.status, refused.body.error.code], [409, "ACCOUNT_EXISTS"]);
    assert.deepEqual((await admin.query("select name, password_hash from users where id = $1", [known.id])).rows[0], before);
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and user_id = $2", [ws.id, known.id]), 0);

    // A revoked link creates no account.
    const gone = await invite(ws.id, owner, { email: "revoked.hire@example.test", role: "REP" });
    const dead = await token("revoked.hire@example.test");
    await call("DELETE", T.invitation, at(T.invitation, { workspaceId: ws.id, invitationId: gone.body.data.invitationId }, { as: owner }));
    assert.equal((await join({ token: dead, name: "Late", password })).body.error.code, "INVITATION_INVALID");
    assert.equal(await count("select count(*) from users where normalized_email = 'revoked.hire@example.test'"), 0);

    // Without a session the limit is per link.
    await redisCommand("SET", `tenancy:invitation-link:${digest(theirs)}`, "20", "EX", "900");
    assert.equal((await look(theirs)).status, 429);
    assert.equal((await join({ token: theirs, name: "Kim", password })).status, 429);
  });

  // TC-TEN-006: AC-TEN-037, 038, 039, 041 and the pending list.
  await t.test("TC-TEN-006 replace, revoke, expire, resend and reactivate", async () => {
    const owner = await user("Owen Owner");
    const adminUser = await user("Abe Admin");
    const xavier = await user("Xavier Invitee");
    const yara = await user("Yara Invitee");
    const former = await user("Fran Former");
    const ws = await workspace("Lifecycle Co", [
      { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" },
      { user: former, role: "MANAGER", status: "DEACTIVATED" },
    ]);
    const [, , formerId] = ws.memberships;
    const one = (id) => ({ workspaceId: ws.id, invitationId: id });

    // AC-TEN-037: inviting again replaces the Pending invitation; the first link stops working, the new one works.
    const first = await invite(ws.id, adminUser, { email: xavier.email, role: "REP" });
    const link1 = await token(xavier.email);
    const second = await invite(ws.id, adminUser, { email: xavier.email, role: "MANAGER" });
    assert.equal(second.status, 201);
    assert.equal(second.body.data.invitationId, first.body.data.invitationId, "replaced in place");
    assert.equal(await count("select count(*) from invitations where email = $1 and status = 'PENDING'", [xavier.email]), 1);
    const link2 = await token(xavier.email, 1);
    assert.notEqual(link1, link2);
    assert.equal((await preview(xavier, link1)).body.error.code, "INVITATION_INVALID");
    const shown = await preview(xavier, link2);
    assert.deepEqual([shown.status, shown.body.data.role], [200, "MANAGER"]);
    assert.equal((await audit(ws.id, "invitation.issued")).at(-1).changes.replaced, true);

    // AC-TEN-038: a revoked link is invalid; revoking or resending again is 409.
    const revoke = (id, as = adminUser) => call("DELETE", T.invitation, at(T.invitation, one(id), { as }));
    const resend = (id, as = adminUser) => call("POST", T.resend, at(T.resend, one(id), { as }));
    const revoked = await revoke(first.body.data.invitationId);
    assert.equal(revoked.status, 204);
    assert.equal((await invitation(first.body.data.invitationId)).status, "REVOKED");
    assert.equal((await accept(xavier, link2)).body.error.code, "INVITATION_INVALID");
    for (const res of [await revoke(first.body.data.invitationId), await resend(first.body.data.invitationId)]) {
      assert.deepEqual([res.status, res.body.error.code], [409, "INVITATION_NOT_PENDING"]);
    }
    assert.deepEqual((await audit(ws.id, "invitation.revoked"))[0].changes, { status: { old: "PENDING", new: "REVOKED" } });

    // AC-TEN-039: 7 days and 1 second old (clock set in the database) is refused; a resend restarts the expiry.
    const late = await invite(ws.id, owner, { email: yara.email, role: "REP" });
    const old = await token(yara.email);
    await admin.query("update invitations set expires_at = statement_timestamp() - interval '1 second' where id = $1", [late.body.data.invitationId]);
    assert.equal((await accept(yara, old)).body.error.code, "INVITATION_INVALID");
    const listed = await call("GET", T.invitations, at(T.invitations, { workspaceId: ws.id }, { as: owner }));
    assert.equal(listed.body.data.find((i) => i.invitationId === late.body.data.invitationId).expired, true);
    const resent = await resend(late.body.data.invitationId);
    assert.equal(resent.status, 202);
    assert.equal(resent.body.data.expired, false);
    assert.ok(Date.parse(resent.body.data.expiresAt) > Date.now() + 6.99 * 86_400_000);
    const fresh = await token(yara.email, 1);
    assert.equal((await accept(yara, old)).status, 400, "the earlier link is void");
    assert.equal((await accept(yara, fresh)).status, 200);
    const [resentEntry] = await audit(ws.id, "invitation.resent");
    assert.deepEqual(Object.keys(resentEntry.changes), ["expiresAt"]);

    // Resending an Admin invitation is inviting as Admin: Owner only (BR-TEN-014).
    const adminInvite = await invite(ws.id, owner, { email: "second.admin@example.test", role: "ADMIN" });
    assert.equal((await resend(adminInvite.body.data.invitationId, adminUser)).status, 403);
    assert.equal((await resend(adminInvite.body.data.invitationId, owner)).status, 202);
    assert.equal((await revoke(randomUUID())).status, 404);
    assert.equal((await call("DELETE", T.invitation, { path: `/api/v1/workspaces/${ws.id}/invitations/nope`, as: owner })).status, 400);
    assert.equal((await call("POST", T.resend, at(T.resend, one(adminInvite.body.data.invitationId), { as: owner, body: { x: 1 } }))).status, 400);

    // AC-TEN-041: a Deactivated member invited again keeps their membership ID; flags only survive for Managers.
    const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'Old team') returning id", [ws.id]);
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, true)", [ws.id, team.id, formerId]);
    const back = await invite(ws.id, owner, { email: former.email, role: "REP" });
    assert.equal(back.status, 201, "a Deactivated member is not ALREADY_MEMBER");
    const joined = await accept(former, await token(former.email));
    assert.deepEqual(joined.body.data, { workspaceId: ws.id, membershipId: formerId });
    const { rows: [restored] } = await admin.query("select * from workspace_memberships where id = $1", [formerId]);
    assert.deepEqual([restored.status, restored.role, restored.deactivated_at, restored.version], ["ACTIVE", "REP", null, 2]);
    const { rows: [flag] } = await admin.query("select is_manager from team_members where membership_id = $1", [formerId]);
    assert.equal(flag.is_manager, false, "team membership kept, manager flag cleared (BR-TEN-017, 018)");
    const reactivation = (await audit(ws.id, "invitation.accepted")).find((e) => e.changes.membershipId === formerId);
    assert.deepEqual(reactivation.changes, {
      status: { old: "PENDING", new: "ACCEPTED" }, membershipId: formerId, role: "REP", reactivated: true,
      managerFlagsCleared: [team.id],
    });

    // The pending list: Pending only, in issue order, paged; a cursor is bound to its workspace.
    for (let i = 0; i < 3; i += 1) await invite(ws.id, owner, { email: `page${i}@example.test`, role: "REP" });
    const seen = [];
    let cursor = "";
    do {
      const page = await call("GET", T.invitations, at(T.invitations, { workspaceId: ws.id }, { as: adminUser, path: `/api/v1/workspaces/${ws.id}/invitations?limit=2${cursor ? `&cursor=${cursor}` : ""}` }));
      assert.equal(page.status, 200);
      seen.push(...page.body.data.map((i) => i.email));
      cursor = page.body.nextCursor ?? "";
    } while (cursor);
    assert.deepEqual(seen, ["second.admin@example.test", "page0@example.test", "page1@example.test", "page2@example.test"]);
    const other = await workspace("Other", [{ user: owner, role: "OWNER" }]);
    const firstPage = await call("GET", T.invitations, { path: `/api/v1/workspaces/${ws.id}/invitations?limit=1`, as: owner });
    assert.equal((await call("GET", T.invitations, { path: `/api/v1/workspaces/${other.id}/invitations?cursor=${firstPage.body.nextCursor}`, as: owner })).status, 400);
    for (const query of ["?limit=0", "?limit=101", "?status=PENDING"]) {
      assert.equal((await call("GET", T.invitations, { path: `/api/v1/workspaces/${ws.id}/invitations${query}`, as: owner })).status, 400, query);
    }
  });

  // The worker delivers (D26): a failed send is tried again by itself, and a resend still replaces the link (WF-02).
  await t.test("TC-TEN-006 a failed delivery is retried and a resend sends a new link", async () => {
    const owner = await user("Dee Owner");
    const later = await user("Lou Later");
    const ws = await workspace("Delivery Co", [{ user: owner, role: "OWNER" }]);
    await exec("docker", ["pause", stack.mailContainer.getId()]);
    let created;
    try {
      created = await invite(ws.id, owner, { email: later.email, role: "REP" });
    } finally {
      await exec("docker", ["unpause", stack.mailContainer.getId()]);
    }
    assert.equal(created.status, 201);
    assert.equal((await invitation(created.body.data.invitationId)).status, "PENDING");
    const first = await token(later.email);
    const resent = await call("POST", T.resend, at(T.resend, { workspaceId: ws.id, invitationId: created.body.data.invitationId }, { as: owner }));
    assert.equal(resent.status, 202);
    const second = await token(later.email, 1);
    assert.notEqual(second, first);
    assert.equal((await accept(later, first)).status, 400, "the earlier link is void");
    assert.equal((await accept(later, second)).status, 200);
  });

  // AC-TEN-034 and AC-TEN-049: limits answer 429 with Retry-After; Redis or PostgreSQL failures leave nothing behind.
  await t.test("TC-TEN-006 TC-TEN-003 invitation limits, fail-closed limiter and rollback", async () => {
    const owner = await user("Lim Owner");
    const busy = await user("Busy Owner");
    const invitee = await user("Ina Invitee");
    const ws = await workspace("Limits Co", [{ user: owner, role: "OWNER" }]);
    const busyWs = await workspace("Busy Co", [{ user: busy, role: "OWNER" }]);
    // At the per-workspace limit (50 per hour).
    await redisCommand("SET", `tenancy:invite:workspace:${ws.id}`, "50", "EX", "3600");
    const limited = await invite(ws.id, owner, { email: "over@example.test", role: "REP" });
    assert.deepEqual([limited.status, limited.body.error.code], [429, "RATE_LIMITED"]);
    assert.ok(Number(limited.headers.get("retry-after")) > 3000);
    // At the per-inviter limit across workspaces (BR-TEN-024), in a workspace with no invitations yet.
    await redisCommand("SET", `tenancy:invite:user:${busy.id}`, "50", "EX", "3600");
    assert.equal((await invite(busyWs.id, busy, { email: "over@example.test", role: "REP" })).status, 429);
    assert.equal(await count("select count(*) from invitations where email = 'over@example.test'"), 0);
    // Preview and accept: 20 per 15 minutes per user.
    await redisCommand("SET", `tenancy:invitation-lookup:${invitee.id}`, "20", "EX", "900");
    assert.equal((await preview(invitee, "A".repeat(43))).status, 429);
    await redisCommand("DEL", `tenancy:invitation-lookup:${invitee.id}`, `tenancy:invite:workspace:${ws.id}`);

    // AC-TEN-049: Redis unavailable, the fail-closed limits answer 503 and nothing is created.
    await exec("docker", ["pause", stack.redisContainer.getId()]);
    try {
      const down = await invite(ws.id, owner, { email: "redis.down@example.test", role: "REP" });
      assert.deepEqual([down.status, down.body.error.code], [503, "UNAVAILABLE"]);
      assert.equal((await accept(invitee, "A".repeat(43))).status, 503);
    } finally {
      await exec("docker", ["unpause", stack.redisContainer.getId()]);
    }
    assert.equal(await count("select count(*) from invitations where email = 'redis.down@example.test'"), 0);

    // AC-TEN-049 and AC-TEN-048: a database failure after the insert rolls back the invitation and its audit entry.
    await admin.query(`create function fail_injection() returns trigger language plpgsql as $$
      begin raise exception 'injected failure'; end $$`);
    try {
      await admin.query(`create trigger fail_injection after insert on invitations for each row
        when (new.email = 'db.down@example.test') execute function fail_injection()`);
      const failed = await invite(ws.id, owner, { email: "db.down@example.test", role: "REP" });
      assert.equal(failed.status, 503);
      assert.equal(await count("select count(*) from invitations where email = 'db.down@example.test'"), 0);
      assert.equal(await count("select count(*) from audit_logs where workspace_id = $1", [ws.id]), 0);
      // An accept whose audit write fails creates no membership and leaves the invitation Pending.
      const pending = await invite(ws.id, owner, { email: invitee.email, role: "REP" });
      const link = await token(invitee.email);
      await admin.query(`create trigger fail_injection_audit before insert on audit_logs for each row
        when (new.action = 'invitation.accepted') execute function fail_injection()`);
      assert.equal((await accept(invitee, link)).status, 503);
      assert.equal(await count("select count(*) from workspace_memberships where user_id = $1", [invitee.id]), 0);
      assert.equal((await invitation(pending.body.data.invitationId)).status, "PENDING");
    } finally {
      await admin.query("drop trigger if exists fail_injection on invitations; drop trigger if exists fail_injection_audit on audit_logs; drop function fail_injection()");
    }
  });

  // TC-TEN-007 and TC-TEN-002: AC-TEN-044, 046, 018, 042, 030, 045 and BR-TEN-017 under concurrency.
  await t.test("TC-TEN-007 TC-TEN-002 teams, manager flags and visibility scope", async () => {
    const owner = await user("Tia Owner");
    const adminUser = await user("Tom Admin");
    const managerUser = await user("Mia Manager");
    const rep = await user("Ron Rep");
    const rep2 = await user("Rex Rep");
    const gone = await user("Gus Gone");
    const racer = await user("Ray Racer");
    const ws = await workspace("Teams Co", [
      { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: managerUser, role: "MANAGER" },
      { user: rep, role: "REP" }, { user: rep2, role: "REP" }, { user: gone, role: "REP", status: "DEACTIVATED" },
      { user: racer, role: "MANAGER" },
    ]);
    const [ownerId, adminId, managerId, repId, rep2Id, goneId, racerId] = ws.memberships;
    const actor = (membershipId, userId, role) => ({ workspaceId: ws.id, membershipId, userId, role });
    const create = (as, name) => call("POST", T.teams, at(T.teams, { workspaceId: ws.id }, { as, body: { name } }));
    const put = (teamId, membershipId, isManager, as = adminUser) =>
      call("PUT", T.teamMember, at(T.teamMember, { workspaceId: ws.id, teamId, membershipId }, { as, body: { isManager } }));
    const remove = (teamId, membershipId) =>
      call("DELETE", T.teamMember, at(T.teamMember, { workspaceId: ws.id, teamId, membershipId }, { as: adminUser }));
    const list = (as) => call("GET", T.teams, at(T.teams, { workspaceId: ws.id }, { as }));

    // An empty list for everyone; creation for Owner and Admin only.
    assert.deepEqual((await list(rep)).body, { data: [] });
    for (const as of [managerUser, rep]) assert.equal((await create(as, "Nope")).status, 403);
    const north = await create(adminUser, "  North  ");
    assert.equal(north.status, 201);
    assert.deepEqual([north.body.data.name, north.body.data.members], ["North", []]);
    assert.deepEqual((await audit(ws.id, "team.created"))[0].changes, { name: "North" });
    // AC-TEN-046: names are unique ignoring case.
    const dup = await create(owner, "north");
    assert.deepEqual([dup.status, dup.body.error.code], [409, "DUPLICATE_NAME"]);
    for (const name of ["   ", "x".repeat(201), "bad\u0007name"]) assert.equal((await create(owner, name)).status, 400);
    assert.equal((await create(owner, "é".repeat(200))).status, 201, "200 code points");
    const south = await create(owner, "South");
    const X = north.body.data.teamId;
    const Y = south.body.data.teamId;

    // AC-TEN-044: only Manager-role members get the flag; only Active members join.
    const notManager = await put(X, repId, true);
    assert.deepEqual([notManager.status, notManager.body.error.code], [400, "NOT_MANAGER_ROLE"]);
    const inactive = await put(X, goneId, false);
    assert.deepEqual([inactive.status, inactive.body.error.code], [400, "INACTIVE_MEMBER"]);
    assert.equal((await put(X, managerId, true, rep)).status, 403);
    const added = await put(X, managerId, true);
    assert.deepEqual(added.body.data, { membershipId: managerId, name: "Mia Manager", role: "MANAGER", status: "ACTIVE", isManager: true });
    assert.equal((await put(X, repId, false)).status, 200);
    assert.equal((await put(Y, managerId, true)).status, 200);
    assert.equal((await put(Y, rep2Id, false)).status, 200);
    const entries = (await audit(ws.id, "team.member-added")).length;
    assert.equal((await put(X, managerId, true)).status, 200);
    assert.equal((await audit(ws.id, "team.member-added")).length, entries, "an unchanged flag writes nothing");
    assert.equal((await put(X, managerId, false)).status, 200);
    assert.deepEqual((await audit(ws.id, "team.manager-changed"))[0].changes, { membershipId: managerId, isManager: { old: true, new: false } });
    assert.equal((await put(X, managerId, true)).status, 200);

    // Rename: same rules, the unchanged name writes nothing.
    const renamed = await call("PATCH", T.team, at(T.team, { workspaceId: ws.id, teamId: X }, { as: owner, body: { name: "North East" } }));
    assert.deepEqual([renamed.status, renamed.body.data.name, renamed.body.data.members.length], [200, "North East", 2]);
    assert.equal((await call("PATCH", T.team, at(T.team, { workspaceId: ws.id, teamId: X }, { as: owner, body: { name: "SOUTH" } }))).body.error.code, "DUPLICATE_NAME");
    assert.equal((await call("PATCH", T.team, at(T.team, { workspaceId: ws.id, teamId: X }, { as: owner, body: { name: "North East" } }))).status, 200);
    assert.equal((await audit(ws.id, "team.renamed")).length, 1);
    assert.equal((await call("PATCH", T.team, at(T.team, { workspaceId: ws.id, teamId: randomUUID() }, { as: owner, body: { name: "Z" } }))).status, 404);

    // AC-TEN-042: deactivating a Rep keeps their team memberships, audits it, and their next request is 404.
    const deactivated = await call("PATCH", T.membership, at(T.membership, { workspaceId: ws.id, membershipId: rep2Id }, { as: adminUser, body: { expectedVersion: 1, status: "DEACTIVATED" } }));
    assert.equal(deactivated.status, 200);
    assert.equal((await call("GET", T.teams, at(T.teams, { workspaceId: ws.id }, { as: rep2 }))).status, 404);
    assert.equal(await count("select count(*) from team_members where membership_id = $1", [rep2Id]), 1);
    assert.equal((await audit(ws.id, "membership.deactivated")).length, 1);
    const listed = await list(rep);
    assert.deepEqual(listed.body.data.map((team) => team.name).sort(), ["North East", "South", "é".repeat(200)].sort());
    assert.ok(listed.body.data.flatMap((team) => team.members).every((m) => !("email" in m)));
    const southView = listed.body.data.find((team) => team.name === "South");
    assert.equal(southView.members.find((m) => m.membershipId === rep2Id).status, "DEACTIVATED");

    // AC-TEN-018: a Manager of X and Y sees themselves and every member of both, including the Deactivated Rep.
    const managerActor = actor(managerId, managerUser.id, "MANAGER");
    assert.deepEqual(await scopeOf(managerActor), { all: false, membershipIds: [managerId, repId, rep2Id].sort() });
    assert.deepEqual(await scopeOf(actor(repId, rep.id, "REP")), { all: false, membershipIds: [repId] });
    assert.deepEqual(await scopeOf(actor(racerId, racer.id, "MANAGER")), { all: false, membershipIds: [racerId] });
    for (const [id, u, role] of [[ownerId, owner, "OWNER"], [adminId, adminUser, "ADMIN"]]) {
      assert.deepEqual(await scopeOf(actor(id, u.id, role)), { all: true });
    }

    // AC-TEN-030: Manager → Rep clears both flags in the same transaction; the scope shrinks on the next request.
    const demoted = await call("PATCH", T.membership, at(T.membership, { workspaceId: ws.id, membershipId: managerId }, { as: owner, body: { expectedVersion: 1, role: "REP" } }));
    assert.equal(demoted.status, 200);
    assert.equal(await count("select count(*) from team_members where membership_id = $1 and is_manager", [managerId]), 0);
    assert.equal(await count("select count(*) from team_members where membership_id = $1", [managerId]), 2, "still a member");
    const roleEntry = (await audit(ws.id, "membership.role-changed")).at(-1);
    assert.deepEqual(roleEntry.changes, { role: { old: "MANAGER", new: "REP" }, managerFlagsCleared: [X, Y].sort() });
    assert.deepEqual(await scopeOf(actor(managerId, managerUser.id, "REP")), { all: false, membershipIds: [managerId] });

    // BR-TEN-017 under concurrency: setting a flag races a role change; a non-Manager never keeps a flag.
    let version = 1;
    for (let round = 0; round < 5; round += 1) {
      await admin.query("update workspace_memberships set role = 'MANAGER', version = version + 1 where id = $1", [racerId]);
      version += 1;
      await Promise.all([
        put(X, racerId, true),
        call("PATCH", T.membership, at(T.membership, { workspaceId: ws.id, membershipId: racerId }, { as: owner, body: { expectedVersion: version, role: "REP" } })),
      ]);
      version += 1;
      const { rows: [state] } = await admin.query(
        `select m.role, coalesce(bool_or(t.is_manager), false) as flagged from workspace_memberships m
         left join team_members t on t.membership_id = m.id where m.id = $1 group by m.role`, [racerId]);
      assert.ok(state.role === "MANAGER" || !state.flagged, `round ${round}: ${JSON.stringify(state)}`);
      await admin.query("update team_members set is_manager = false where membership_id = $1", [racerId]);
    }

    // AC-TEN-045: deleting a team keeps every membership and ends the manager's view of its members.
    await call("PATCH", T.membership, at(T.membership, { workspaceId: ws.id, membershipId: managerId }, { as: owner, body: { expectedVersion: 2, role: "MANAGER" } }));
    assert.equal((await put(Y, managerId, true)).status, 200);
    assert.ok((await scopeOf(managerActor)).membershipIds.includes(rep2Id));
    const members = await count("select count(*) from workspace_memberships where workspace_id = $1", [ws.id]);
    const deleted = await call("DELETE", T.team, at(T.team, { workspaceId: ws.id, teamId: Y }, { as: adminUser }));
    assert.equal(deleted.status, 204);
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1", [ws.id]), members);
    assert.equal(await count("select count(*) from team_members where team_id = $1", [Y]), 0);
    assert.ok(!(await scopeOf(managerActor)).membershipIds.includes(rep2Id));
    assert.deepEqual((await audit(ws.id, "team.deleted"))[0].changes, { name: "South" });
    assert.equal((await call("DELETE", T.team, at(T.team, { workspaceId: ws.id, teamId: Y }, { as: adminUser }))).status, 404);
    // Removing a member; removing them again is 404.
    assert.equal((await remove(X, repId)).status, 204);
    assert.deepEqual((await audit(ws.id, "team.member-removed"))[0].changes, { membershipId: repId, isManager: false });
    assert.equal((await remove(X, repId)).status, 404);
  });

  // TC-TEN-004 and TC-PLT-003: AC-TEN-021, 022, 024 and AC-PLT-006.
  await t.test("TC-TEN-004 TC-PLT-003 teams and invitations stay inside their workspace", async () => {
    const a = await user("Amy Alpha");
    const b = await user("Ben Beta");
    const bRep = await user("Bea Beta Rep");
    const wsA = await workspace("Alpha", [{ user: a, role: "OWNER" }]);
    const wsB = await workspace("Beta", [{ user: b, role: "OWNER" }, { user: bRep, role: "REP" }]);
    const [aId] = wsA.memberships;
    const [, bRepId] = wsB.memberships;
    const teamA = (await call("POST", T.teams, at(T.teams, { workspaceId: wsA.id }, { as: a, body: { name: "A team" } }))).body.data.teamId;
    const teamB = (await call("POST", T.teams, at(T.teams, { workspaceId: wsB.id }, { as: b, body: { name: "B team" } }))).body.data.teamId;
    const invB = (await invite(wsB.id, b, { email: "beta.invitee@example.test", role: "REP" })).body.data.invitationId;
    await token("beta.invitee@example.test"); // Delivered, so the link's hash is stored.
    const hashB = (await invitation(invB)).token_hash;

    // AC-TEN-021: B's team, invitation and membership IDs under A's workspace path are 404; nothing changes.
    const as = { as: a };
    const attempts = [
      call("PATCH", T.team, at(T.team, { workspaceId: wsA.id, teamId: teamB }, { ...as, body: { name: "Taken" } })),
      call("DELETE", T.team, at(T.team, { workspaceId: wsA.id, teamId: teamB }, as)),
      call("PUT", T.teamMember, at(T.teamMember, { workspaceId: wsA.id, teamId: teamA, membershipId: bRepId }, { ...as, body: { isManager: false } })),
      call("PUT", T.teamMember, at(T.teamMember, { workspaceId: wsA.id, teamId: teamB, membershipId: aId }, { ...as, body: { isManager: false } })),
      call("DELETE", T.teamMember, at(T.teamMember, { workspaceId: wsA.id, teamId: teamB, membershipId: bRepId }, as)),
      call("POST", T.resend, at(T.resend, { workspaceId: wsA.id, invitationId: invB }, as)),
      call("DELETE", T.invitation, at(T.invitation, { workspaceId: wsA.id, invitationId: invB }, as)),
      call("GET", T.teams, at(T.teams, { workspaceId: wsB.id }, as)),
    ];
    for (const res of await Promise.all(attempts)) assert.equal(res.status, 404);
    const { rows: [stillB] } = await admin.query("select name from teams where id = $1", [teamB]);
    assert.equal(stillB.name, "B team");
    const stillInv = await invitation(invB);
    assert.deepEqual([stillInv.status, stillInv.token_hash], ["PENDING", hashB]);
    assert.equal(await count("select count(*) from team_members where workspace_id in ($1, $2)", [wsA.id, wsB.id]), 0);

    // AC-TEN-024: the composite foreign keys refuse a team-member row that mixes workspaces.
    for (const workspaceId of [wsA.id, wsB.id]) {
      await assert.rejects(
        admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [workspaceId, teamA, bRepId]),
        (error) => error.code === "23503",
      );
    }

    // AC-TEN-022: without context the app role sees no rows and cannot insert; with A's context, only A's rows.
    for (const table of ["teams", "team_members", "invitations"]) {
      assert.equal(Number((await appRole.query(`select count(*) from ${table}`)).rows[0].count), 0, table);
    }
    await assert.rejects(appRole.query("insert into teams (workspace_id, name) values ($1, 'Sneaky')", [wsA.id]), (e) => e.code === "42501");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [wsA.id]);
      const { rows } = await appRole.query("select workspace_id from teams union all select workspace_id from invitations");
      assert.ok(rows.length > 0 && rows.every((row) => row.workspace_id === wsA.id));
    } finally {
      await appRole.query("rollback");
    }

    // AC-PLT-006: the lookup context shows only the row with that hash, read-only, and nothing without it.
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.invitation_token_hash', $1, true)", [hashB]);
      const { rows } = await appRole.query("select id from invitations");
      assert.deepEqual(rows.map((row) => row.id), [invB]);
      const changed = await appRole.query("update invitations set status = 'REVOKED' where id = $1", [invB]);
      assert.equal(changed.rowCount, 0, "the lookup policy grants SELECT only");
      assert.equal(Number((await appRole.query("select count(*) from workspace_memberships")).rows[0].count), 0);
    } finally {
      await appRole.query("rollback");
    }
    await assert.rejects(appRole.query("delete from invitations"), (e) => e.code === "42501", "no DELETE grant");
  });

  // Concurrency and edge cases found in review: BR-TEN-013 and AC-TEN-046 under races, scope without the flag,
  // acceptance into a workspace awaiting erasure (BR-TEN-023), and D47's revoke rule.
  await t.test("TC-TEN-006 TC-TEN-007 concurrent invites and team creation, and edge cases", async () => {
    const owner = await user("Cora Owner");
    const adminUser = await user("Cal Admin");
    const plainManager = await user("Pat Manager");
    const member = await user("Mel Member");
    const target = await user("Tara Target");
    const ws = await workspace("Edge Co", [
      { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" },
      { user: plainManager, role: "MANAGER" }, { user: member, role: "REP" },
    ]);
    const [, , plainManagerId, memberId] = ws.memberships;

    // BR-TEN-013 under a race: five simultaneous invites of one address leave exactly one Pending invitation.
    const invites = await Promise.all(
      Array.from({ length: 5 }, () => invite(ws.id, owner, { email: target.email, role: "REP" })),
    );
    assert.deepEqual(invites.map((r) => r.status), [201, 201, 201, 201, 201]);
    assert.equal(new Set(invites.map((r) => r.body.data.invitationId)).size, 1);
    assert.equal(await count("select count(*) from invitations where email = $1 and status = 'PENDING'", [target.email]), 1);
    assert.equal((await audit(ws.id, "invitation.issued")).filter((e) => e.changes.replaced === false).length, 1);

    // AC-TEN-046 under a race: five simultaneous creates of one name give one team and four 409s.
    const creates = await Promise.all(
      Array.from({ length: 5 }, () => call("POST", T.teams, at(T.teams, { workspaceId: ws.id }, { as: owner, body: { name: "Race" } }))),
    );
    assert.deepEqual(creates.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
    assert.equal(await count("select count(*) from teams where workspace_id = $1", [ws.id]), 1);

    // A Manager who is in a team without the flag sees only their own records (AC-TEN-018 boundary).
    const teamId = creates.find((r) => r.status === 201).body.data.teamId;
    const put = (membershipId, isManager) =>
      call("PUT", T.teamMember, at(T.teamMember, { workspaceId: ws.id, teamId, membershipId }, { as: owner, body: { isManager } }));
    assert.equal((await put(plainManagerId, false)).status, 200);
    assert.equal((await put(memberId, false)).status, 200);
    const plain = { workspaceId: ws.id, membershipId: plainManagerId, userId: plainManager.id, role: "MANAGER" };
    assert.deepEqual(await scopeOf(plain), { all: false, membershipIds: [plainManagerId] });
    assert.equal((await put(plainManagerId, true)).status, 200);
    assert.deepEqual(await scopeOf(plain), { all: false, membershipIds: [plainManagerId, memberId].sort() });

    // D47 item 2: an Admin may not resend an Admin invitation but may revoke it.
    const adminInvite = await invite(ws.id, owner, { email: "edge.admin@example.test", role: "ADMIN" });
    const at1 = { workspaceId: ws.id, invitationId: adminInvite.body.data.invitationId };
    assert.equal((await call("POST", T.resend, at(T.resend, at1, { as: adminUser }))).status, 403);
    assert.equal((await call("DELETE", T.invitation, at(T.invitation, at1, { as: adminUser }))).status, 204);

    // BR-TEN-023: a workspace awaiting erasure cannot be joined; the link answers like any invalid link.
    const link = await token(target.email);
    await admin.query(
      `update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days'
       where id = $1`, [ws.id]);
    try {
      assert.equal((await preview(target, link)).body.error.code, "INVITATION_INVALID");
      assert.equal((await accept(target, link)).body.error.code, "INVITATION_INVALID");
      assert.equal(await count("select count(*) from workspace_memberships where user_id = $1", [target.id]), 0);
    } finally {
      await admin.query(
        "update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    }
    // AC-OPS-028: neither can a suspended one, and its name is not told.
    await suspend(admin, ws.id);
    try {
      for (const answer of [await preview(target, link), await accept(target, link)]) assert.equal(answer.body.error.code, "INVITATION_INVALID");
    } finally {
      await reactivate(admin, ws.id);
    }
    assert.equal((await accept(target, link)).status, 200, "the same link works once the workspace is active again");
  });

  // TC-TEN-008 AC-TEN-050: every new unsafe operation refuses a missing or wrong CSRF token and a foreign Origin.
  await t.test("TC-TEN-008 CSRF and Origin on every new unsafe Tenancy operation", async () => {
    const owner = await user("Cass Owner");
    const ws = await workspace("Csrf Co", [{ user: owner, role: "OWNER" }]);
    const [ownerId] = ws.memberships;
    const team = (await call("POST", T.teams, at(T.teams, { workspaceId: ws.id }, { as: owner, body: { name: "Kept" } }))).body.data.teamId;
    const inv = (await invite(ws.id, owner, { email: "csrf.target@example.test", role: "REP" })).body.data.invitationId;
    const operations = [
      ["POST", T.invitations, { workspaceId: ws.id }, { email: "csrf.new@example.test", role: "REP" }],
      ["POST", T.resend, { workspaceId: ws.id, invitationId: inv }, undefined],
      ["DELETE", T.invitation, { workspaceId: ws.id, invitationId: inv }, undefined],
      ["POST", T.preview, {}, { token: "A".repeat(43) }],
      ["POST", T.join, {}, { token: "A".repeat(43), name: "Forged", password: "a long enough password" }],
      ["POST", T.accept, {}, { token: "A".repeat(43) }],
      ["POST", T.teams, { workspaceId: ws.id }, { name: "Forged" }],
      ["PATCH", T.team, { workspaceId: ws.id, teamId: team }, { name: "Forged" }],
      ["DELETE", T.team, { workspaceId: ws.id, teamId: team }, undefined],
      ["PUT", T.teamMember, { workspaceId: ws.id, teamId: team, membershipId: ownerId }, { isManager: false }],
      ["DELETE", T.teamMember, { workspaceId: ws.id, teamId: team, membershipId: ownerId }, undefined],
    ];
    const audits = await count("select count(*) from audit_logs where workspace_id = $1", [ws.id]);
    for (const [method, template, values, body] of operations) {
      for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "wrong" }, { Origin: "https://evil.example" }]) {
        const res = await call(method, template, at(template, values, { as: owner, body, headers }));
        assert.equal(res.status, 403, `${method} ${template} ${JSON.stringify(headers)}`);
      }
    }
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1", [ws.id]), audits);
    assert.equal(await count("select count(*) from teams where workspace_id = $1 and name = 'Kept'", [ws.id]), 1);
    assert.equal((await invitation(inv)).status, "PENDING");
  });

  // TC-TEN-006 AC-TEN-040 (WF-02.AC6): no link secret outside the email: audit, every invitation column, events, Redis with
  // its queues, and the log output of the API and the worker.
  await t.test("TC-TEN-006 link secrets never reach audit, storage, Redis or logs", async () => {
    assert.ok(tokens.length >= 8, "the suite delivered several links");
    const { rows: auditRows } = await admin.query("select changes::text as text from audit_logs");
    const { rows: invitationRows } = await admin.query("select row_to_json(i)::text as text from invitations i");
    const { rows: eventRows } = await admin.query("select row_to_json(e)::text as text from outbox_events e");
    assert.ok(eventRows.length >= tokens.length);
    const { stdout: redisKeys } = await redisCommand("--scan");
    const { stdout: jobs } = await redisCommand("EVAL", `local out = {} for _, key in ipairs(redis.call('KEYS', 'bull:*')) do
      if redis.call('TYPE', key).ok == 'hash' then for _, value in ipairs(redis.call('HGETALL', key)) do out[#out + 1] = value end end
      end return out`, "0");
    assert.ok(jobs.includes("tenancy.invitation-email"), "the jobs are there to be searched");
    for (const secret of tokens) {
      for (const row of [...auditRows, ...invitationRows, ...eventRows]) assert.ok(!row.text.includes(secret));
      assert.ok(!redisKeys.includes(secret) && !jobs.includes(secret));
      assert.ok(!logged.some((line) => line.includes(secret)));
    }
    const hashes = new Set(invitationRows.map((row) => JSON.parse(row.text).token_hash));
    assert.ok(tokens.some((secret) => hashes.has(digest(secret))), "the stored values are hashes of delivered links");
  });
});
