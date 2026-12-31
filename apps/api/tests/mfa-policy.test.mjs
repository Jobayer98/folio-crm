import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { workspaceMfaPolicyInput } from "@folio/contracts/tenancy";
import { PATH_METADATA } from "@nestjs/common/constants.js";
import { Reflector } from "@nestjs/core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { IdentityDirectory, accountsWithMfa } from "../dist/auth/public.js";
import { Erasure } from "../dist/tenancy/erasure.js";
import { TenancyController } from "../dist/tenancy/controller.js";
import { MISSING_SHOWN, MfaPolicy, policyView, refusalToRequire } from "../dist/tenancy/mfa-policy.js";
import { WorkspacePipeline, declaredPermissions, reconfirmActor, resolveActor, worksWhenLocked, worksWhileSuspended } from "../dist/tenancy/pipeline.js";

// The database is a stand-in that answers each statement from `state` and keeps what was sent. It proves which
// statements a request sends and in which order, not what PostgreSQL makes of them.
const workspaceId = randomUUID();
const membershipId = randomUUID();
const owner = { id: randomUUID(), name: "Olga Owner" };
const rep = { id: randomUUID(), name: "Rae Rep" };
const demo = { id: randomUUID(), name: "Demo Visitor" };

function setUp({ requireMfa = false, withMfa = [], members = [owner, rep], role = "OWNER", member = true, suspended = false, status = "ACTIVE", demoAccount } = {}) {
  const statements = [];
  const rowsOf = (table, sql) => {
    const workspace = { require_mfa: requireMfa, status, erasure_started_at: null, suspended_at: suspended ? "2026-12-01T00:00:00Z" : null };
    if (table === "workspaces") return [workspace];
    if (table === "workspace_memberships") {
      // The list of everybody asks for the accounts alone; every other read is about the caller.
      if (/^select "user_id" from/.test(sql)) return members.map(({ id }) => ({ user_id: id }));
      return member ? [{ ...workspace, id: membershipId, role, custom_role_id: null }] : [];
    }
    if (table === "user_mfa") return withMfa.map(({ id }) => ({ user_id: id }));
    if (table === "users") return /where "users"."normalized_email" =/.test(sql) ? (demoAccount ? [{ id: demoAccount.id }] : []) : members.map(({ id, name }) => ({ id, name, normalized_email: `${name}@example.test` }));
    return [];
  };
  const tx = drizzle(async (sql, params) => {
    const table = /(?:from|into|update) "(\w+)"/.exec(sql)[1];
    statements.push({ kind: sql.split(" ")[0], table, sql, params });
    const listed = /^select (.*?) from /.exec(sql)?.[1];
    if (!listed) return { rows: [] };
    const asked = table === "user_mfa" ? rowsOf(table, sql).filter((row) => params.includes(row.user_id)) : rowsOf(table, sql);
    return { rows: asked.map((row) => listed.split(", ").map((column) => row[/"(\w+)"$/.exec(column)[1]] ?? null)) };
  });
  const contexts = [];
  const database = {
    db: tx,
    async run(context, work) {
      contexts.push(context);
      return work(tx);
    },
    afterCommit() {},
  };
  const written = () => statements.filter(({ kind }) => kind !== "select").map(({ kind, table }) => `${kind} ${table}`);
  return { tx, database, statements, written, contexts, asked: (table) => statements.filter((one) => one.table === table).length };
}
const refusal = (status, code) => (error) => {
  assert.equal(error.getStatus?.(), status, String(error.cause ?? error));
  assert.equal(error.getResponse().error.code, code);
  return true;
};
const actor = (role = "OWNER") => ({ workspaceId, membershipId, userId: owner.id, role });

test("AC-IDN-017 a member without two-step sign-in is refused, one with it is let in", async () => {
  const reference = { userId: owner.id, workspaceId };
  await assert.rejects(resolveActor(setUp({ requireMfa: true }).tx, reference), refusal(403, "MFA_SETUP_REQUIRED"));
  await assert.rejects(resolveActor(setUp({ requireMfa: true, withMfa: [rep] }).tx, reference), refusal(403, "MFA_SETUP_REQUIRED"), "somebody else's does not help");
  for (const role of ["OWNER", "ADMIN", "MANAGER", "REP"]) {
    await assert.rejects(resolveActor(setUp({ requireMfa: true, role }).tx, reference), refusal(403, "MFA_SETUP_REQUIRED"), role);
    assert.equal((await resolveActor(setUp({ requireMfa: true, withMfa: [owner], role }).tx, reference)).role, role);
  }
});

test("AC-IDN-017 a workspace without the rule is unaffected and does not even look", async () => {
  const other = setUp({ requireMfa: false });
  assert.equal((await resolveActor(other.tx, { userId: owner.id, workspaceId })).membershipId, membershipId);
  assert.equal(other.asked("user_mfa"), 0);
});

test("AC-IDN-017 somebody who is no member learns nothing about the rule", async () => {
  const stranger = setUp({ requireMfa: true, member: false });
  await assert.rejects(resolveActor(stranger.tx, { userId: owner.id, workspaceId }), refusal(404, "NOT_FOUND"));
  assert.equal(stranger.asked("user_mfa"), 0);
});

test("AC-IDN-017 the routes that stay open while the workspace is suspended are closed as well", async () => {
  for (const whileSuspended of [undefined, "OWNER", "MEMBER"]) {
    const closed = setUp({ requireMfa: true, suspended: true });
    await assert.rejects(resolveActor(closed.tx, { userId: owner.id, workspaceId, whileSuspended }), refusal(403, "MFA_SETUP_REQUIRED"));
  }
  await assert.rejects(resolveActor(setUp({ requireMfa: true, withMfa: [owner], suspended: true }).tx, { userId: owner.id, workspaceId }), refusal(403, "WORKSPACE_SUSPENDED"));
});

test("AC-IDN-017 a command that was let in is refused when two-step sign-in went off meanwhile", async () => {
  await assert.rejects(reconfirmActor(setUp({ requireMfa: true }).tx, actor()), refusal(403, "MFA_SETUP_REQUIRED"));
});

test("AC-IDN-017 the pipeline refuses every route of the workspace before its controller", async () => {
  const handlers = Object.getOwnPropertyNames(TenancyController.prototype)
    .map((name) => TenancyController.prototype[name])
    .filter((handler) => declaredPermissions(handler).length > 0);
  assert.ok(handlers.length >= 9, `${handlers.length} routes`);
  for (const handler of handlers) {
    const { database } = setUp({ requireMfa: true });
    const auth = { assertBrowserCommand() {}, authenticate: async () => ({ userId: owner.id }) };
    const access = { closed: async () => new Map(), features: async () => [] };
    const pipeline = new WorkspacePipeline(new Reflector(), auth, database, { isLocked: async () => false }, access);
    const req = { method: "GET", params: { workspaceId } };
    const context = { getHandler: () => handler, getClass: () => TenancyController, switchToHttp: () => ({ getRequest: () => req }) };
    await assert.rejects(pipeline.canActivate(context), refusal(403, "MFA_SETUP_REQUIRED"), handler.name);
    assert.equal(req.actor, undefined);
  }
});

test("AC-IDN-017 cancelling the erasure, which has no pipeline, is refused as well", async () => {
  const auth = { assertBrowserCommand() {}, authenticate: async () => ({ userId: owner.id }) };
  const waiting = (state) => {
    const made = setUp({ requireMfa: true, status: "ERASURE_REQUESTED", ...state });
    const erasure = Object.assign(Object.create(Erasure.prototype), { database: made.database, auth });
    return { ...made, cancel: () => erasure.cancel({}, workspaceId) };
  };
  const refused = waiting({});
  await assert.rejects(refused.cancel(), refusal(403, "MFA_SETUP_REQUIRED"));
  assert.deepEqual(refused.written(), []);
  await assert.rejects(waiting({ member: false }).cancel(), refusal(404, "NOT_FOUND"));
  const allowed = waiting({ withMfa: [owner] });
  await allowed.cancel();
  assert.deepEqual(allowed.written(), ["update workspaces", "insert audit_logs"], "an Owner with it can still cancel");
});

test("only a finished set-up counts, and an empty list asks nothing", async () => {
  const { tx, statements } = setUp({ withMfa: [rep] });
  assert.deepEqual(await accountsWithMfa(tx, []), new Set());
  assert.equal(statements.length, 0);
  assert.deepEqual(await accountsWithMfa(tx, [owner.id, rep.id]), new Set([rep.id]));
  assert.match(statements[0].sql, /"enabled_at" is not null/);
});

const policy = (made, demoAccount) => {
  const identity = new IdentityDirectory(made.database);
  if (demoAccount) identity.demoVisitor = "demo@example.test";
  return new MfaPolicy(made.database, identity);
};

test("AC-IDN-017 an Owner without two-step sign-in can't turn the rule on", async () => {
  const made = setUp({ withMfa: [rep] });
  await assert.rejects(policy(made).set(actor(), { requireMfa: true }), refusal(409, "OWNER_MFA_NEEDED"));
  assert.deepEqual(made.written(), []);
});

test("AC-IDN-017 an Owner with it turns the rule on and off; each change is audited once", async () => {
  for (const [before, after] of [[false, true], [true, false]]) {
    const made = setUp({ requireMfa: before, withMfa: [owner] });
    const { data } = await policy(made).set(actor(), { requireMfa: after });
    assert.deepEqual(data, { requireMfa: after, ownMfa: true, memberCount: 2, missingCount: 1, missing: ["Rae Rep"] });
    assert.deepEqual(made.written(), ["update workspaces", "insert audit_logs"]);
    const [update, entry] = made.statements.filter(({ kind }) => kind !== "select");
    assert.doesNotMatch(update.sql, /"version"/, "somebody who edits the settings keeps their work");
    assert.ok(update.params.includes(workspaceId));
    assert.ok(entry.params.includes("workspace.mfa-required-changed"));
    assert.ok(entry.params.some((value) => typeof value === "string" && value.includes(JSON.stringify({ requireMfa: { old: before, new: after } }))));
    assert.match(made.statements[0].sql, /from "workspaces".* for update$/, "the workspace is locked before anything is decided");
    assert.deepEqual(made.contexts, [{ workspaceId }]);
    // The stand-in answers whatever is asked, so what limits the question is checked here: this workspace, active members.
    const people = made.statements.filter(({ table }) => table === "workspace_memberships");
    assert.ok(people.length >= 2);
    for (const { sql, params } of people) {
      assert.match(sql, /"workspace_id" = \$\d/);
      assert.match(sql, /"workspace_memberships"."status" = \$\d/);
      assert.ok(params.includes(workspaceId) && params.includes("ACTIVE"), sql);
    }
  }
});

test("setting what is set already changes and records nothing", async () => {
  for (const requireMfa of [true, false]) {
    const made = setUp({ requireMfa, withMfa: [owner] });
    assert.equal((await policy(made).set(actor(), { requireMfa })).data.requireMfa, requireMfa);
    assert.deepEqual(made.written(), []);
  }
});

test("an Owner who was demoted after the request was let in changes nothing", async () => {
  for (const role of ["ADMIN", "MANAGER", "REP"]) {
    const made = setUp({ withMfa: [owner], role });
    await assert.rejects(policy(made).set(actor(), { requireMfa: true }), refusal(403, "FORBIDDEN"), role);
    assert.deepEqual(made.written(), []);
  }
});

test("the rule can't be turned on where visitors of the demo are members, and can be turned off there", async () => {
  const members = [owner, demo];
  const open = setUp({ withMfa: [owner], members, demoAccount: demo });
  await assert.rejects(policy(open, true).set(actor(), { requireMfa: true }), refusal(409, "DEMO_MEMBER"));
  assert.deepEqual(open.written(), []);
  const on = setUp({ requireMfa: true, withMfa: [owner], members, demoAccount: demo });
  assert.equal((await policy(on, true).set(actor(), { requireMfa: false })).data.requireMfa, false);
  const elsewhere = setUp({ withMfa: [owner], demoAccount: demo });
  assert.equal((await policy(elsewhere, true).set(actor(), { requireMfa: true })).data.requireMfa, true, "the demo account is no member here");
  // No exception for the demo account either, should it become a member later: it is refused like anybody.
  await assert.rejects(resolveActor(setUp({ requireMfa: true, withMfa: [owner], members }).tx, { userId: demo.id, workspaceId }), refusal(403, "MFA_SETUP_REQUIRED"));
});

test("a server without a demo looks for no demo account", async () => {
  const { tx, statements } = setUp();
  const identity = new IdentityDirectory({});
  identity.demoVisitor = null;
  assert.equal(await identity.demoVisitorId(tx), null);
  assert.equal(statements.length, 0);
});

test("why the rule can't be turned on", () => {
  assert.equal(refusalToRequire({ ownMfa: true, demoIsMember: false }), null);
  assert.equal(refusalToRequire({ ownMfa: true, demoIsMember: true }), "DEMO_MEMBER");
  assert.equal(refusalToRequire({ ownMfa: false, demoIsMember: false }), "OWNER_MFA_NEEDED");
  assert.equal(refusalToRequire({ ownMfa: false, demoIsMember: true }), "OWNER_MFA_NEEDED");
});

test("who has not set it up: by name, at most twenty of them, all of them counted", () => {
  const people = (count) => Array.from({ length: count }, (_, index) => ({ userId: `u${index}`, name: `Member ${String(count - index).padStart(2, "0")}` }));
  const view = (count, withMfa = []) => policyView({ requireMfa: false, callerId: "u0", members: people(count), withMfa: new Set(withMfa) });
  assert.deepEqual(view(1, ["u0"]), { requireMfa: false, ownMfa: true, memberCount: 1, missingCount: 0, missing: [] });
  assert.deepEqual(view(3, ["u1", "somebody-who-left"]), { requireMfa: false, ownMfa: false, memberCount: 3, missingCount: 2, missing: ["Member 01", "Member 03"] });
  assert.equal(view(MISSING_SHOWN).missing.length, MISSING_SHOWN);
  const many = view(MISSING_SHOWN + 1);
  assert.deepEqual([many.missing.length, many.missingCount], [MISSING_SHOWN, MISSING_SHOWN + 1]);
});

test("the rule takes a boolean and nothing else", () => {
  for (const requireMfa of [true, false]) assert.deepEqual(workspaceMfaPolicyInput.parse({ requireMfa }), { requireMfa });
  for (const body of [undefined, null, {}, [], "true", { requireMfa: "true" }, { requireMfa: 1 }, { requireMfa: null }, { requireMfa: true, name: "x" }]) {
    assert.equal(workspaceMfaPolicyInput.safeParse(body).success, false, JSON.stringify(body));
  }
});

test("both routes are for Owners, and closed while the workspace is suspended or locked for payment", () => {
  for (const name of ["getMfaPolicy", "setMfaPolicy"]) {
    const handler = TenancyController.prototype[name];
    assert.equal(Reflect.getMetadata(PATH_METADATA, handler), ":workspaceId/settings");
    assert.deepEqual(declaredPermissions(handler), ["workspace.mfa.manage"]);
    assert.equal(worksWhileSuspended(handler), undefined);
    assert.equal(worksWhenLocked(handler), false);
  }
});
