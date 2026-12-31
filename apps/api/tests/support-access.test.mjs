import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { operatorAccessQuery, operatorAccessRequest, operatorAccessView } from "@folio/contracts/operator-console";
import { accessHoursText, accessNever, accessScopeText, accessScopes, accessTimeLeft, denySupportAccessInput, listSupportAccessQuery } from "@folio/contracts/support";
import { drizzle } from "drizzle-orm/pg-proxy";
import { AccessRequestsController } from "../dist/operator-console/access-controller.js";
import { decisionOf, decisionSubject, endOf, openUntil, refusalOf, stateAt, viewRefusal } from "../dist/operator-console/access-rules.js";
import { AccessScopes } from "../dist/operator-console/access-scopes.js";
import { REQUIREMENT } from "../dist/operator-console/access.js";
import { OperatorLog } from "../dist/operator-console/log.js";
import { MemberAccess, MemberAccessController } from "../dist/operator-console/member-access.js";
import { MemberSupport } from "../dist/operator-console/member-support.js";
import { decidedAccess, raise } from "../dist/operator-console/notices.js";
import { SupportAccessRequests, accessRequestEmail, accessRequestMail } from "../dist/operator-console/support-access.js";
import { DeliveryLog } from "../dist/platform/delivery-log.js";
import { declaredPermissions, worksWhenLocked, worksWhileSuspended } from "../dist/tenancy/pipeline.js";

const HOUR = 3_600_000;
const now = new Date("2026-12-31T10:00:00.000Z");
const after = (ms) => new Date(now.getTime() + ms);
const refusal = (status, code) => (error) => {
  assert.equal(error.getStatus?.(), status, String(error.cause ?? error));
  assert.equal(error.getResponse().error.code, code);
  return true;
};

// ---- Rules ----

test("TC-OPS-017 AC-OPS-091 the clock ends a request, and the end itself is outside", () => {
  for (const state of ["PENDING_APPROVAL", "ACTIVE"]) {
    assert.equal(stateAt({ state, expiresAt: after(1) }, now), state);
    assert.equal(stateAt({ state, expiresAt: now }, now), "EXPIRED");
    assert.equal(stateAt({ state, expiresAt: after(-1) }, now), "EXPIRED");
  }
  for (const state of ["DENIED", "REVOKED"]) assert.equal(stateAt({ state, expiresAt: after(-HOUR) }, now), state, "a decision stays what it was");
});

test("TC-OPS-017 AC-OPS-092 every step fits one state only, so a second one is refused", () => {
  const fits = { approve: "PENDING_APPROVAL", deny: "PENDING_APPROVAL", withdraw: "PENDING_APPROVAL", end: "ACTIVE" };
  for (const [step, wanted] of Object.entries(fits)) {
    const refused = step === "end" ? "ACCESS_NOT_ACTIVE" : "ACCESS_NOT_PENDING";
    for (const state of ["PENDING_APPROVAL", "ACTIVE", "DENIED", "REVOKED"]) assert.equal(refusalOf(step, { state, expiresAt: after(1) }, now), state === wanted ? null : refused, `${step} ${state}`);
    assert.equal(refusalOf(step, { state: wanted, expiresAt: now }, now), refused, `${step} after its time`);
  }
});

test("TC-OPS-017 the time runs from the approval", () => {
  assert.equal(openUntil(now, 1).getTime(), now.getTime() + HOUR);
  assert.equal(openUntil(now, 24).getTime(), now.getTime() + 24 * HOUR);
  const none = { decidedAt: null, endedAt: null };
  assert.deepEqual(endOf({ state: "ACTIVE", expiresAt: after(5), ...none, decidedAt: now }), after(5));
  assert.deepEqual(endOf({ state: "DENIED", expiresAt: after(5), ...none, decidedAt: now }), now);
  assert.deepEqual(endOf({ state: "REVOKED", expiresAt: after(5), decidedAt: now, endedAt: after(2) }), after(2));
});

test("TC-OPS-017 AC-OPS-089 AC-OPS-090 AC-OPS-091 a view needs the operator who asked, open access and an approved scope", () => {
  const request = { state: "ACTIVE", expiresAt: after(1), operatorId: "me", scopes: ["JOBS"] };
  assert.equal(viewRefusal(request, { operatorId: "me", scope: "JOBS" }, now), null);
  assert.equal(viewRefusal(request, { operatorId: "you", scope: "JOBS" }, now), "ACCESS_NOT_YOURS");
  for (const scope of ["CONFIGURATION", "INTEGRATIONS", "BILLING"]) assert.equal(viewRefusal(request, { operatorId: "me", scope }, now), "SCOPE_NOT_APPROVED");
  for (const state of ["PENDING_APPROVAL", "DENIED", "REVOKED"]) assert.equal(viewRefusal({ ...request, state }, { operatorId: "me", scope: "JOBS" }, now), "ACCESS_NOT_OPEN", state);
  assert.equal(viewRefusal({ ...request, expiresAt: now }, { operatorId: "me", scope: "JOBS" }, now), "ACCESS_NOT_OPEN");
});

test("TC-OPS-017 a notice names one decision, and anything else names none", () => {
  const id = randomUUID();
  for (const decision of ["ACTIVE", "DENIED"]) assert.deepEqual(decisionOf(decisionSubject(id, decision)), { requestId: id, decision });
  for (const wrong of ["", id, `${id} REVOKED`, `${id} ACTIVE more`, " ACTIVE"]) assert.equal(decisionOf(wrong), null, wrong);
});

test("AC-OPS-095 what is left is never shown as nothing while it is open", () => {
  const left = (ms) => accessTimeLeft(after(ms).toISOString(), now.getTime());
  assert.equal(left(0), null);
  assert.equal(left(-1), null);
  assert.equal(left(1), "1 min");
  assert.equal(left(HOUR), "1 h");
  assert.equal(left(HOUR - 1), "1 h");
  assert.equal(left(3 * HOUR + 12 * 60_000), "3 h 12 min");
  assert.equal(accessTimeLeft("not a time", now.getTime()), null);
  assert.equal(accessHoursText(1), "1 hour");
  assert.equal(accessHoursText(24), "24 hours");
});

// ---- Input ----

test("TC-OPS-017 a request names a business, closed scopes, one of three durations and a reason of 15 to 400 characters", () => {
  const good = { businessId: randomUUID(), scopes: ["JOBS", "CONFIGURATION"], hours: 4, reason: "x".repeat(15) };
  const passes = (change) => operatorAccessRequest.safeParse({ ...good, ...change }).success;
  assert.deepEqual(operatorAccessRequest.parse(good).scopes, ["CONFIGURATION", "JOBS"], "in the usual order");
  assert.equal(operatorAccessRequest.parse({ ...good, reason: "  first line\r\nsecond line " }).reason, "first line\nsecond line");
  assert.ok(passes({ reason: "x".repeat(400) }));
  assert.ok(passes({ reason: "\u{1F600}".repeat(15) }));
  for (const reason of ["\u{1F600}".repeat(14), "x".repeat(14), `${" ".repeat(20)}short`, "x".repeat(401), `${"x".repeat(20)}\u0000`, 5, undefined]) assert.equal(passes({ reason }), false, String(reason));
  for (const scopes of [[], ["LEADS"], ["JOBS", "JOBS"], ["jobs"], "JOBS", undefined, [...accessScopes, "JOBS"]]) assert.equal(passes({ scopes }), false, String(scopes));
  for (const hours of [1, 4, 24]) assert.ok(passes({ hours }));
  for (const hours of [0, 2, 25, "4", -1, null, undefined]) assert.equal(passes({ hours }), false, String(hours));
  assert.ok(passes({ ticketId: randomUUID() }));
  for (const wrong of [{ ticketId: "FS-1" }, { businessId: "nope" }, { businessId: undefined }, { state: "ACTIVE" }, { operatorId: randomUUID() }]) assert.equal(passes(wrong), false, JSON.stringify(wrong));
});

test("TC-OPS-017 a view names one scope, a denial at most a short note, a list only known filters", () => {
  assert.ok(operatorAccessView.safeParse({ scope: "BILLING" }).success);
  for (const wrong of [{}, { scope: "DEALS" }, { scope: ["BILLING"] }, { scope: "BILLING", more: 1 }]) assert.equal(operatorAccessView.safeParse(wrong).success, false);
  assert.deepEqual(denySupportAccessInput.parse({}), {});
  assert.equal(denySupportAccessInput.parse({ note: "   " }).note, undefined, "an empty note is none");
  assert.equal(denySupportAccessInput.parse({ note: ` ${"n".repeat(200)} ` }).note.length, 200);
  for (const wrong of [{ note: "n".repeat(201) }, { note: "a\nb" }, { note: 1 }, { reason: "x" }, null]) assert.equal(denySupportAccessInput.safeParse(wrong).success, false, JSON.stringify(wrong));
  assert.equal(operatorAccessQuery.parse({}).sort, "-number");
  for (const wrong of [{ state: "OPEN" }, { business: "x" }, { sort: "reason" }, { more: "1" }]) assert.equal(operatorAccessQuery.safeParse(wrong).success, false, JSON.stringify(wrong));
  for (const wrong of [{ limit: "0" }, { limit: "101" }, { cursor: "" }, { state: "ACTIVE" }]) assert.equal(listSupportAccessQuery.safeParse(wrong).success, false, JSON.stringify(wrong));
});

// ---- With a stand-in for the database ----
// It answers each statement from `rows` and keeps what was sent. It proves which statements are sent, in which order and
// in whose name, not what PostgreSQL makes of them.

const workspaceId = randomUUID();
const requestId = randomUUID();
const membershipId = randomUUID();
const userId = randomUUID();
const devon = { id: randomUUID(), name: "Devon Ashby", role: "Support", permissions: new Set(["support.view", "support.access"]) };
const source = { ip: "203.0.113.7" };

/** The parts of a select list; commas inside parentheses belong to an expression. */
function columnsOf(list) {
  const parts = [""];
  let depth = 0;
  for (const char of list) {
    if (char === "(") depth += 1;
    if (char === ")") depth -= 1;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim());
}
function standIn(rows) {
  const statements = [];
  const tx = drizzle(async (sql, params) => {
    const table = /(?:from|into|update) \(?(?:select .*? from )?"(\w+)"/.exec(sql)?.[1] ?? null;
    const statement = { kind: sql.trim().split(" ")[0], table, sql, params };
    statements.push(statement);
    const list = /^select (.*?) from /.exec(sql)?.[1] ?? / returning (.*)$/.exec(sql)?.[1];
    if (!list) return { rows: [] };
    const found = rows(statement) ?? [];
    return {
      rows: found.map((row) =>
        columnsOf(list).map((column) => {
          const [, of, name] = /^(?:"(\w+)"\.)?"(\w+)"$/.exec(column) ?? [null, null, /"(\w+)"$/.exec(column)?.[1] ?? "value"];
          return (of && row[of] ? row[of][name] : row[name]) ?? null;
        }),
      ),
    };
  });
  const contexts = [];
  const database = { configured: true, db: tx, afterCommit() {}, async run(first, second) { contexts.push(second ? first : {}); return (second ?? first)(tx); } };
  const written = () => statements.filter(({ kind }) => kind === "insert" || kind === "update" || kind === "delete").map(({ kind, table }) => `${kind} ${table}`);
  const sent = (table, kind) => statements.find((one) => one.table === table && one.kind === kind);
  return { tx, database, statements, contexts, written, sent };
}

const stored = (change = {}) => ({
  id: requestId, workspace_id: workspaceId, number: 1007, support_request_id: null, operator_id: devon.id, operator_name: devon.name, scopes: ["CONFIGURATION"], hours: 4,
  reason: "To check why new quotes print your old address.", state: "PENDING_APPROVAL", expires_at: new Date(Date.now() + HOUR).toISOString(), decided_by: null, decided_at: null, denial_note: null,
  ended_at: null, ended_by_membership_id: null, ended_by_operator_id: null, version: 1, created_at: "2026-12-30T08:00:00.000Z", updated_at: "2026-12-30T08:00:00.000Z", ...change,
});
const active = (change = {}) => stored({ state: "ACTIVE", decided_by: membershipId, decided_at: new Date(Date.now() - HOUR).toISOString(), ...change });

// ---- The Owner's side ----

/** `roles` are what each read of the membership finds, so that somebody can lose the role between two of them. */
function ownerSide({ request = stored(), roles = ["OWNER"], listed = [], seen = [], refusedByPolicy = false } = {}) {
  let read = 0;
  const made = standIn(({ kind, table, sql }) => {
    if (kind === "update") return refusedByPolicy ? [] : [{ id: requestId }];
    if (table === "workspace_memberships" || table === "workspaces") {
      const role = roles[Math.min(read, roles.length - 1)];
      read += 1;
      return role ? [{ id: membershipId, role, custom_role_id: null, status: "ACTIVE", require_mfa: false, erasure_started_at: null, suspended_at: null }] : [];
    }
    if (table === "support_access_requests") return /for update/.test(sql) ? (request ? [request] : []) : listed.shift() ?? [];
    return table === "support_access_views" ? seen : [];
  });
  const members = { describeMembers: async (_actor, ids) => new Map(ids.map((id) => [id, { name: "Amara Okafor" }])) };
  return { ...made, access: new MemberAccess(made.database, members), actor: { workspaceId, membershipId, userId, role: roles[0] } };
}

test("TC-OPS-017 AC-OPS-089 an Owner approves: the time starts now, with an audit entry and one event", async () => {
  const side = ownerSide();
  const before = Date.now();
  const { data } = await side.access.approve(side.actor, requestId);
  assert.equal(data.state, "ACTIVE");
  assert.equal(data.decidedBy, "Amara Okafor");
  const until = Date.parse(data.endsAt) - 4 * HOUR;
  assert.ok(until >= before && until <= Date.now(), data.endsAt);
  assert.deepEqual(side.written(), ["update support_access_requests", "insert audit_logs", "insert outbox_events"]);
  assert.deepEqual(side.contexts, [{ workspaceId, userId }], "in the Owner's own name, which the table's policy reads");
  assert.ok(side.sent("audit_logs", "insert").params.includes("support-access.approved"));
  const event = side.sent("outbox_events", "insert").params;
  assert.ok(event.includes("operator-console.access-decided"));
  assert.ok(event.some((value) => typeof value === "string" && value.includes('"decision":"ACTIVE"')));
});

test("TC-OPS-017 an Owner denies, with or without a note, or ends", async () => {
  const denied = ownerSide();
  const { data } = await denied.access.deny(denied.actor, requestId, { note: "Not this week" });
  assert.equal(data.state, "DENIED");
  assert.equal(data.denialNote, "Not this week");
  assert.ok(denied.sent("audit_logs", "insert").params.includes("support-access.denied"));
  assert.equal((await ownerSide().access.deny(denied.actor, requestId, {})).data.denialNote, null);

  const ended = ownerSide({ request: active() });
  const over = (await ended.access.end(ended.actor, requestId)).data;
  assert.equal(over.state, "REVOKED");
  assert.equal(over.endedBy, "Amara Okafor");
  assert.deepEqual(ended.written(), ["update support_access_requests", "insert audit_logs"], "nobody is told by an event that it ended");
});

test("AC-OPS-089 nobody but an Owner decides, also not one who lost the role meanwhile", async () => {
  for (const step of ["approve", "deny", "end"])
    for (const roles of [["ADMIN"], ["MANAGER"], ["REP"], ["OWNER", "ADMIN"]]) {
      const side = ownerSide({ roles, request: step === "end" ? active() : stored() });
      await assert.rejects(side.access[step](side.actor, requestId, {}), refusal(403, "FORBIDDEN"), `${step} ${roles}`);
      assert.deepEqual(side.written(), [], `${step} ${roles}`);
    }
  const gone = ownerSide({ roles: [undefined] });
  await assert.rejects(gone.access.approve(gone.actor, requestId), refusal(404, "NOT_FOUND"));
});

test("AC-OPS-089 a decision that the table's policy lets change nothing is neither audited nor told", async () => {
  for (const [step, request] of [["approve", stored()], ["deny", stored()], ["end", active()]]) {
    const side = ownerSide({ request, refusedByPolicy: true });
    await assert.rejects(side.access[step](side.actor, requestId, {}), refusal(404, "NOT_FOUND"), step);
    assert.deepEqual(side.written(), ["update support_access_requests"], step);
  }
});

test("AC-OPS-094 opening one part often cannot push another part out of the Owner's list", async () => {
  const side = ownerSide({ listed: [[active()], []] });
  await side.access.list(side.actor, {});
  const { sql } = side.statements.find(({ sql }) => /row_number/.test(sql));
  assert.match(sql, /row_number\(\) over \(partition by [^)]*"request_id", [^)]*"scope" order by/);
  assert.match(sql, /count\(\*\) over \(partition by [^,)]*"request_id"\)/, "all are counted together");
});

test("AC-OPS-092 a step that finds the request decided, withdrawn or over is refused and changes nothing", async () => {
  const past = new Date(Date.now() - 1).toISOString();
  const cases = [
    ["approve", stored({ state: "REVOKED", ended_at: past, ended_by_operator_id: devon.id }), "ACCESS_NOT_PENDING"],
    ["approve", active(), "ACCESS_NOT_PENDING"],
    ["approve", stored({ expires_at: past }), "ACCESS_NOT_PENDING"],
    ["deny", active(), "ACCESS_NOT_PENDING"],
    ["end", stored(), "ACCESS_NOT_ACTIVE"],
    ["end", active({ expires_at: past }), "ACCESS_NOT_ACTIVE"],
  ];
  for (const [step, request, code] of cases) {
    const side = ownerSide({ request });
    await assert.rejects(side.access[step](side.actor, requestId, {}), refusal(409, code), `${step} ${request.state}`);
    assert.deepEqual(side.written(), []);
  }
  const missing = ownerSide({ request: null });
  await assert.rejects(missing.access.approve(missing.actor, requestId), refusal(404, "NOT_FOUND"));
});

test("AC-OPS-094 AC-OPS-095 the Owner reads who, why, what, how long and what was opened, and not which account it was", async () => {
  const seen = [{ request_id: requestId, scope: "CONFIGURATION", viewed_at: "2026-12-31T09:44:00.000Z", place: 1, total: 3 }];
  const side = ownerSide({ listed: [[active()], []], seen });
  const { open, data, nextCursor } = await side.access.list(side.actor, {});
  assert.deepEqual(data, []);
  assert.equal(nextCursor, null);
  const [one] = open;
  assert.equal(one.number, "SA-1007");
  assert.equal(one.operatorName, "Devon Ashby");
  assert.equal(one.reason, stored().reason);
  assert.deepEqual([one.scopes, one.hours, one.state], [["CONFIGURATION"], 4, "ACTIVE"]);
  assert.deepEqual(one.views, [{ scope: "CONFIGURATION", viewedAt: "2026-12-31T09:44:00.000Z" }]);
  assert.equal(one.viewCount, 3);
  assert.ok(!JSON.stringify(open).includes(devon.id));
  assert.ok(side.statements.every(({ sql }) => !/operator_id/.test(sql)), "the CRM's role may not read it either");
  await assert.rejects(side.access.list(side.actor, { cursor: "made-up" }), refusal(400, "INVALID_INPUT"));
});

// ---- The console's side ----

function consoleSide({ request = active(), business = { id: workspaceId, name: "Harbor & Pine", status: "ACTIVE" }, open = [], owners = [], ticket, scopes } = {}) {
  const made = standIn(({ kind, table, sql }) => {
    if (kind === "insert") return table === "support_access_requests" ? [{ number: 1008 }] : table === "support_access_views" ? [{ viewed_at: "2026-12-31T09:44:00.000Z" }] : [];
    if (table === "support_access_requests") {
      if (/join/.test(sql)) return request ? [{ support_access_requests: request, operator_businesses: business, support_requests: { number: null } }] : [];
      return /for update/.test(sql) ? (request ? [request] : []) : open;
    }
    if (table === "operator_businesses") return business ? [business] : [];
    if (table === "operator_business_members") return owners;
    if (table === "support_requests") return ticket ? [ticket] : [];
    return table === "support_access_views" && /count\(/.test(sql) ? [{ value: 0 }] : [];
  });
  const reads = [];
  const reader = scopes ?? { read: async (...asked) => {
      reads.push({ asked, before: made.written() });
      return { jobs: { jobs: [], more: false } };
    },
  };
  return { ...made, reads, access: new SupportAccessRequests(made.database, new OperatorLog(made.database), reader) };
}
const wanted = { businessId: workspaceId, scopes: ["JOBS"], hours: 1, reason: "The last sync stopped halfway." };
const resultOf = (side) => side.statements.filter(({ kind, table }) => kind === "insert" && table === "operator_audit_logs").map(({ params }) => params.find((value) => ["SUCCESS", "DENIED", "FAILURE"].includes(value)));

test("TC-OPS-017 AC-OPS-089 asking opens nothing and tells every active Owner once", async () => {
  const owners = [{ id: randomUUID() }, { id: randomUUID() }];
  const side = consoleSide({ request: stored(), owners });
  const { data } = await side.access.request(wanted, devon, source);
  assert.equal(data.state, "PENDING_APPROVAL");
  assert.deepEqual(side.reads, []);
  assert.deepEqual(side.written(), ["insert support_access_requests", "insert outbox_events", "insert outbox_events", "insert operator_audit_logs"]);
  const asked = side.statements.find(({ table, kind }) => table === "operator_business_members" && kind === "select");
  assert.ok(asked.params.includes("OWNER") && asked.params.includes("ACTIVE"));
  assert.ok(!side.sent("support_access_requests", "insert").params.includes("ACTIVE"));
});

test("TC-OPS-017 a second request, a foreign ticket and a business that is gone are refused", async () => {
  const refused = async (state, input, status, code) => {
    const side = consoleSide(state);
    await assert.rejects(side.access.request({ ...wanted, ...input }, devon, source), refusal(status, code));
    assert.ok(!side.written().includes("insert support_access_requests"), code);
    assert.ok(!side.written().includes("insert outbox_events"), code);
  };
  await refused({ open: [{ number: 1007 }] }, {}, 409, "ACCESS_ALREADY_REQUESTED");
  await refused({}, { ticketId: randomUUID() }, 400, "INVALID_INPUT");
  await refused({ business: null }, {}, 404, "NOT_FOUND");
  await refused({ business: { id: workspaceId, name: "Harbor & Pine", status: "ERASING" } }, {}, 409, "BUSINESS_NOT_FOUND");
});

test("AC-OPS-094 a view is recorded in the Owner's list and the operator log before anything is read", async () => {
  const side = consoleSide({ request: active({ scopes: ["JOBS"] }) });
  const { data } = await side.access.view(requestId, "JOBS", devon, source);
  assert.deepEqual(data, { scope: "JOBS", viewedAt: "2026-12-31T09:44:00.000Z", jobs: { jobs: [], more: false } });
  assert.deepEqual(side.reads, [{ asked: ["JOBS", workspaceId], before: ["insert support_access_views", "insert operator_audit_logs"] }]);
  assert.deepEqual(resultOf(side), ["SUCCESS"]);
});

test("AC-OPS-089 AC-OPS-090 AC-OPS-091 a view that is not allowed reads nothing, shows the Owner nothing and is logged as denied", async () => {
  const past = new Date(Date.now() - 1).toISOString();
  const cases = [
    [stored({ scopes: ["JOBS"] }), "JOBS", "ACCESS_NOT_OPEN"],
    [stored({ state: "DENIED", scopes: ["JOBS"] }), "JOBS", "ACCESS_NOT_OPEN"],
    [active({ state: "REVOKED", ended_at: past, scopes: ["JOBS"] }), "JOBS", "ACCESS_NOT_OPEN"],
    [active({ expires_at: past, scopes: ["JOBS"] }), "JOBS", "ACCESS_NOT_OPEN"],
    [active({ scopes: ["JOBS"] }), "BILLING", "SCOPE_NOT_APPROVED"],
    [active({ scopes: ["JOBS"], operator_id: randomUUID() }), "JOBS", "ACCESS_NOT_YOURS"],
  ];
  for (const [request, scope, code] of cases) {
    const side = consoleSide({ request });
    await assert.rejects(side.access.view(requestId, scope, devon, source), refusal(403, code), code);
    assert.deepEqual(side.reads, [], code);
    assert.deepEqual(side.written(), ["insert operator_audit_logs"], code);
    assert.deepEqual(resultOf(side), ["DENIED"], code);
  }
  const erased = consoleSide({ request: active({ scopes: ["JOBS"] }), business: { id: workspaceId, name: "Harbor & Pine", status: "ERASING" } });
  await assert.rejects(erased.access.view(requestId, "JOBS", devon, source), refusal(409, "BUSINESS_NOT_FOUND"));
  assert.deepEqual(erased.reads, []);
  const missing = consoleSide({ request: null });
  await assert.rejects(missing.access.view(requestId, "JOBS", devon, source), refusal(404, "NOT_FOUND"));
});

test("AC-OPS-092 the console withdraws what waits and ends what is open, and never the other way round", async () => {
  for (const [step, request] of [["withdraw", stored()], ["end", active()]]) {
    const side = consoleSide({ request });
    await side.access[step](requestId, devon, source);
    assert.deepEqual(side.written(), ["update support_access_requests", "insert operator_audit_logs"]);
    const { params } = side.sent("support_access_requests", "update");
    assert.ok(params.includes("REVOKED") && !params.includes("ACTIVE"));
  }
  for (const [step, request, code] of [["withdraw", active(), "ACCESS_NOT_PENDING"], ["end", stored(), "ACCESS_NOT_ACTIVE"], ["withdraw", stored({ state: "DENIED" }), "ACCESS_NOT_PENDING"]]) {
    const side = consoleSide({ request });
    await assert.rejects(side.access[step](requestId, devon, source), refusal(409, code));
    assert.deepEqual(side.written(), ["insert operator_audit_logs"]);
    assert.deepEqual(resultOf(side), ["FAILURE"]);
  }
  for (const name of Object.getOwnPropertyNames(SupportAccessRequests.prototype)) assert.doesNotMatch(name, /approve|deny/i);
});

// ---- What the scopes read ----

test("TC-OPS-003 AC-OPS-093 the scopes read a closed list of tables, none of them with records of customers", async () => {
  const time = "2026-12-31T09:00:00.000Z";
  const made = standIn(({ table }) => {
    const leak = { name: "Set up", secret: "LEAK", payload: "LEAK", body: "LEAK", token: "LEAK", external_id: "LEAK", cursor: "LEAK", id: randomUUID() };
    if (table === "workspaces") return [{ ...leak, currency: "EUR", timezone: "UTC", require_mfa: false }];
    if (table === "operator_businesses") return [{ ...leak, plan_name: "Growth", subscription_state: "ACTIVE", owner_name: "Amara", owner_email: "amara@example.test" }];
    if (table === "operator_business_members") return [{ ...leak, email: "rae@example.test", role: "REP", status: "ACTIVE", joined_at: time }];
    if (table === "operator_invoices") return [{ ...leak, number: "INV-1", status: "PAID", currency: "EUR", total_minor: 100, due_minor: 0, issued_at: time }];
    if (table === "inbound_deliveries") return [{ ...leak, source: "meta", status: "FAILED", error_code: "TIMEOUT", attempts: 2, received_at: time, processed_at: null, value: 1 }];
    return [];
  });
  const job = (workspace, name) => ({ queue: "jobs", id: "7", name, status: "failed", attempts: 1, maxAttempts: 3, errorCode: "TIMEOUT", createdAt: new Date(time), finishedAt: null, workspaceId: workspace, payload: "LEAK", data: { email: "LEAK" } });
  const board = { read: async () => ({ jobs: [job(workspaceId, "own"), job(randomUUID(), "foreign"), job(null, "global")], more: false }) };
  const scopes = new AccessScopes(made.database, made.database, new DeliveryLog(made.database, {}), board);
  const answers = {};
  for (const scope of accessScopes) answers[scope] = await scopes.read(scope, workspaceId);

  const read = new Set(made.statements.flatMap(({ sql }) => [...sql.matchAll(/(?:from|join) "(\w+)"/g)].map(([, table]) => table)));
  assert.deepEqual([...read].sort(), [
    "custom_role_grants", "custom_roles", "inbound_deliveries", "integration_connections", "integration_sync_runs", "operator_business_connections", "operator_business_members",
    "operator_businesses", "operator_invoices", "pipeline_stages", "pipelines", "workspace_memberships", "workspaces",
  ]);
  assert.deepEqual(made.written(), [], "read only");
  for (const { sql, params } of made.statements) assert.ok(params.includes(workspaceId), `of this business only: ${sql}`);

  assert.ok(!JSON.stringify(answers).includes("LEAK"));
  assert.deepEqual(Object.fromEntries(Object.entries(answers).map(([scope, answer]) => [scope, Object.keys(answer)])), { CONFIGURATION: ["configuration"], INTEGRATIONS: ["integrations"], JOBS: ["jobs"], BILLING: ["billing"] });
  assert.deepEqual(answers.JOBS.jobs.jobs.map(({ name }) => name), ["own"], "no job of another business");
  assert.deepEqual(Object.keys(answers.JOBS.jobs.jobs[0]).sort(), ["attempts", "createdAt", "errorCode", "finishedAt", "maxAttempts", "name", "queue", "status"]);
  assert.deepEqual(Object.keys(answers.CONFIGURATION.configuration.members[0]).sort(), ["email", "joinedAt", "name", "role", "status"]);
  assert.deepEqual(Object.keys(answers.INTEGRATIONS.integrations.deliveries[0]).sort(), ["attempts", "errorCode", "processedAt", "receivedAt", "source", "status"]);
  assert.deepEqual(Object.keys(answers.BILLING.billing.invoices[0]).sort(), ["currency", "dueMinor", "issuedAt", "number", "status", "totalMinor"]);
  for (const kind of ["leads", "deals", "contacts", "companies", "activities", "files", "conversations"]) assert.ok(accessNever.includes(kind));
  assert.deepEqual(Object.keys(accessScopeText), [...accessScopes]);
});

// ---- Emails and notices ----

const mailRow = { support_access_requests: stored(), operator_businesses: { name: "Harbor & Pine" }, operator_business_members: { email: "amara@example.test" } };
const emails = { compose: async (_tx, email, values) => ({ subject: email.key, text: JSON.stringify(values) }) };

test("TC-OPS-020 AC-OPS-095 the email leads to the page that decides, and carries nothing that could decide", async () => {
  const { tx, statements } = standIn(({ table }) => (table === "support_access_requests" ? [mailRow] : []));
  const mail = await accessRequestMail(tx, emails, { requestId, membershipId });
  assert.equal(mail.to, "amara@example.test");
  const values = JSON.parse(mail.text);
  assert.deepEqual(Object.keys(values).sort(), Object.keys(accessRequestEmail.variables).sort(), "every variable of the text has a value");
  const url = new URL(values["action.url"]);
  assert.equal(url.pathname, `/w/${workspaceId}/settings/support-access`);
  assert.equal(url.search + url.hash, "", "no step and no secret in the link");
  assert.equal(values["request.number"], "SA-1007");
  assert.equal(values["request.scopes"], "Workspace configuration");
  assert.equal(values["request.duration"], "4 hours");
  assert.ok(statements[0].params.includes("OWNER") && statements[0].params.includes("PENDING_APPROVAL"));
  assert.equal([...accessRequestEmail.body.matchAll(/\]\(/g)].length, 1, "one link");
});

test("TC-OPS-020 no email once the request is answered or the receiver is no Owner any more", async () => {
  assert.equal(await accessRequestMail(standIn(() => []).tx, emails, { requestId, membershipId }), null);
});

test("TC-OPS-017 only the operator who asked is told of the decision, and by email if they want it", async () => {
  const people = (preferences) => [devon.id, randomUUID()].map((id) => ({ operators: { id, preferences }, operator_roles: { permissions: ["support.view"] } }));
  const tell = async (preferences) => {
    const side = standIn(({ kind, table }) => {
      if (table === "operators") return people(preferences);
      return kind === "insert" && table === "operator_notifications" ? [{ id: randomUUID(), operator_id: devon.id }] : [];
    });
    await raise(side.tx, [{ kind: "ACCESS_DECISION", subject: decisionSubject(requestId, "ACTIVE"), businessId: workspaceId, operatorId: devon.id }]);
    return side;
  };
  const told = await tell({});
  const { params } = told.sent("operator_notifications", "insert");
  assert.equal(params.filter((value) => value === "ACCESS_DECISION").length, 1);
  assert.ok(params.includes(devon.id));
  assert.ok(told.written().includes("insert outbox_events"));
  assert.ok(!(await tell({ accessDecisions: false })).written().includes("insert outbox_events"));
});

test("TC-OPS-017 no email says that access is open once it has ended again", async () => {
  const past = new Date(Date.now() - 1).toISOString();
  const read = (request, decision) => decidedAccess(standIn(() => [{ support_access_requests: request, operator_businesses: { name: "Harbor & Pine" } }]).tx, decisionSubject(requestId, decision));
  assert.deepEqual(await read(active(), "ACTIVE"), { id: requestId, number: 1007, businessName: "Harbor & Pine", decision: "ACTIVE" });
  assert.equal((await read(stored({ state: "DENIED" }), "DENIED")).decision, "DENIED");
  for (const over of [active({ state: "REVOKED", ended_at: past }), active({ expires_at: past })]) assert.equal(await read(over, "ACTIVE"), undefined);
});

// ---- Routes, erasure and the table's own rules ----

const routes = (controller) => Object.getOwnPropertyNames(controller.prototype).filter((name) => name !== "constructor").map((name) => [name, controller.prototype[name]]);

test("AC-OPS-089 every route of the CRM is the Owner's alone, and stays open while the workspace is locked or suspended", () => {
  const all = routes(MemberAccessController);
  assert.deepEqual(all.map(([name]) => name).sort(), ["approve", "deny", "end", "list"]);
  for (const [name, handler] of all) {
    assert.deepEqual(declaredPermissions(handler), ["support.access.decide"], name);
    assert.equal(worksWhenLocked(handler), true, name);
    assert.equal(worksWhileSuspended(handler), "OWNER", name);
  }
});

test("TC-OPS-017 the console's routes need the right to see support, or the right to access, and none approves", () => {
  const needed = Object.fromEntries(routes(AccessRequestsController).map(([name, handler]) => [name, Reflect.getMetadata(REQUIREMENT, handler)]));
  assert.deepEqual(needed, { list: "support.view", get: "support.view", request: "support.access", withdraw: "support.access", end: "support.access", view: "support.access" });
});

test("TC-OPS-017 erasure removes the views before the requests, and those before the tickets they name", async () => {
  let purger;
  const support = new MemberSupport({}, {}, { register: (_kind, { impl }) => (purger = impl) });
  support.onModuleInit();
  const deleted = [];
  const name = Symbol.for("drizzle:Name");
  const execute = async ({ queryChunks }) => {
    deleted.push(queryChunks.find((chunk) => chunk && typeof chunk === "object" && name in chunk)[name]);
    return { rowCount: 0 };
  };
  await purger.purge({ execute }, workspaceId, 100);
  assert.deepEqual(deleted, ["support_access_views", "support_access_requests", "support_messages", "support_requests"]);
});

test("AC-OPS-089 the migration gives the console no way to approve and the CRM no way to ask", () => {
  const sql = readFileSync(new URL("../../../packages/database/migrations/0104_support_access.sql", import.meta.url), "utf8").replace(/\s+/g, " ");
  const grant = (role, table) => [...sql.matchAll(/GRANT ([^;]*?) ON "(\w+)" TO (\w+);/g)].filter(([, , on, to]) => on === table && to === role).map(([, rights]) => rights).join(", ");
  for (const table of ["support_access_requests", "support_access_views"]) assert.ok(sql.includes(`ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY`), table);
  const operator = grant("folio_operator", "support_access_requests");
  assert.match(operator, /INSERT/);
  assert.doesNotMatch(operator, /DELETE|decided_by|decided_at|denial_note|"expires_at"/);
  assert.match(sql, /FOR UPDATE TO folio_operator USING \(true\) WITH CHECK \("state" = 'REVOKED'\)/);
  assert.match(sql, /FOR INSERT TO folio_operator WITH CHECK \("state" = 'PENDING_APPROVAL'/);
  const app = grant("folio_app", "support_access_requests");
  assert.doesNotMatch(app, /INSERT|DELETE|"operator_id"|"ended_by_operator_id"/);
  assert.match(sql, /AS RESTRICTIVE TO folio_app .*?m\."role" = 'OWNER'/);
  assert.equal(grant("folio_app", "support_access_views"), "SELECT");
  assert.equal(grant("folio_operator", "support_access_views"), "SELECT, INSERT");
});
