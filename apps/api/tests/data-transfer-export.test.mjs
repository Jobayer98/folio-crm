import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { Exports } from "../dist/data-transfer/exports.js";
import { BlobStore, ErasurePurgers, Participants, Purges } from "../dist/platform/public.js";
import { client, origin, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = { exports: `${W}/exports`, file: `${W}/exports/{exportId}/file`, pipelines: `${W}/pipelines`, deals: `${W}/deals` };
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const decode = async (res) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());
/** RFC 4180 lines without quoted line breaks, which these fixtures never hold. */
const rows = (text) => text.replace(/^\uFEFF/, "").trimEnd().split("\r\n");

// TC-DAT-004 AC-DAT-012 to AC-DAT-016 and TC-DAT-005 AC-DAT-020: exports through the owners' list queries: scope and
// columns, streamed and stored files, download rules, expiry and the purge, limits, audit, the event and erasure.
test("TC-DAT-004 list exports", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_export_test");
  const blobDir = mkdtempSync(join(tmpdir(), "folio-export-"));
  const saved = { BLOB_DIR: process.env.BLOB_DIR, EXPORT_MAX_ROWS: process.env.EXPORT_MAX_ROWS, EXPORT_PER_HOUR: process.env.EXPORT_PER_HOUR };
  Object.assign(process.env, { BLOB_DIR: blobDir, EXPORT_MAX_ROWS: "6000", EXPORT_PER_HOUR: "40" });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  cleanup.push(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(blobDir, { recursive: true, force: true });
  });
  const base = await app.getUrl();
  const call = await client(base);
  const exports = app.get(Exports);
  const blobs = app.get(BlobStore);

  const owner = await user("Olga Owner", "olga@example.test");
  const adminUser = await user("Ada Admin", "ada@example.test");
  const manager = await user("Max Manager", "max@example.test");
  const rep = await user("Rae Rep", "rae@example.test");
  const loner = await user("Lou Manager", "lou@example.test");
  const outsider = await user("Otis Out", "otis@example.test");
  const ws = await workspace("Export Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: loner, role: "MANAGER" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, , managerId, repId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'Asia/Dhaka' where id = $1", [ws.id]);
  const { rows: [north] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, north.id, membershipId, isManager]);
  }
  const lead = (first, last, email, ownerMembershipId, extra = "") =>
    admin.query(
      `insert into leads (workspace_id, first_name, last_name, email, owner_membership_id, created_at${extra ? ", archived_at" : ""})
       values ($1, $2, $3, $4, $5, '2026-12-22T03:30:00Z'${extra ? ", now()" : ""}) returning id`,
      [ws.id, first, last, email, ownerMembershipId],
    );
  await lead("=SUM(A1)", "Formula", "formula@example.com", ownerId);
  await lead("Ada", "Lovelace", "ada@example.com", repId);
  await lead("Max", "Owned", "maxlead@example.com", managerId);
  await lead("Olga", "Own", "olgalead@example.com", ownerId);

  const session = await fetch(`${base}/api/v1/auth/csrf`);
  const token = (await session.json()).data.token;
  const cookie = session.headers.get("set-cookie").split(";")[0];
  /** An export request as the browser sends it, answered as raw text or JSON. */
  const exportAs = (as, body, workspaceId = ws.id) =>
    fetch(`${base}/api/v1/workspaces/${workspaceId}/exports`, {
      method: "POST",
      headers: { Cookie: `${cookie}; ${as.cookie}`, "Content-Type": "application/json", Origin: origin, "X-CSRF-Token": token },
      body: JSON.stringify(body),
    });
  const fileOf = (as, exportId) => fetch(`${base}/api/v1/workspaces/${ws.id}/exports/${exportId}/file`, { headers: { Cookie: `${cookie}; ${as.cookie}` } });
  const leadColumns = ["firstName", "lastName", "email", "owner", "status", "createdAt"];

  await t.test("AC-DAT-013 AC-DAT-014 AC-DAT-016: a small list streams as CSV, formulas neutralized, audited", async () => {
    const res = await exportAs(owner, { entity: "LEAD", columns: leadColumns, sort: [{ field: "lastName", direction: "asc" }] });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/csv; charset=utf-8/);
    // The day in the workspace's own time zone, which is already tomorrow's for the last six hours of a day in UTC.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
    assert.equal(res.headers.get("content-disposition"), `attachment; filename="leads-${today}.csv"`);
    const text = await decode(res);
    assert.ok(text.startsWith("\uFEFF"), "byte-order mark");
    const lines = rows(text);
    assert.equal(lines[0], "First name,Last name,Email,Owner,Status,Created");
    assert.equal(lines.length, 5);
    assert.ok(lines.includes("'=SUM(A1),Formula,formula@example.com,Olga Owner,New,2026-12-22T09:30:00+06:00"), lines.join("\n"));
    assert.ok(lines.includes("Ada,Lovelace,ada@example.com,Rae Rep,New,2026-12-22T09:30:00+06:00"));
    const { rows: [job] } = await admin.query("select * from export_jobs where workspace_id = $1 order by created_at desc limit 1", [ws.id]);
    assert.equal(job.status, "READY");
    assert.equal(job.blob_key, null);
    assert.equal(job.row_count, 4);
    assert.deepEqual(job.columns, leadColumns);
    const { rows: [audit] } = await admin.query("select * from audit_logs where workspace_id = $1 and action = 'export.created' order by occurred_at desc limit 1", [ws.id]);
    assert.equal(audit.entity_id, job.id);
    assert.equal(audit.changes.entity, "LEAD");
    assert.equal(audit.changes.rowCount, 4);
    assert.deepEqual(audit.changes.columns, leadColumns);
    assert.ok(!JSON.stringify(audit.changes).includes("ada@example.com"), "no cells in the audit");
  });

  await t.test("AC-DAT-012: a Manager's and a Rep's exports hold only what they see; filters and search narrow it", async () => {
    const managerText = await decode(await exportAs(manager, { entity: "LEAD", columns: ["email"] }));
    assert.deepEqual(rows(managerText).slice(1).sort(), ["ada@example.com", "maxlead@example.com"]);
    const repRes = await exportAs(rep, { entity: "LEAD", columns: ["email"] });
    assert.equal(repRes.status, 403, "a Rep has no data.export");
    const lonerText = await decode(await exportAs(loner, { entity: "LEAD", columns: ["email"] }));
    assert.deepEqual(rows(lonerText), ["Email"], "a Manager without a team sees no one else's leads");
    const filtered = await decode(
      await exportAs(owner, { entity: "LEAD", columns: ["email"], filter: { op: "and", children: [{ field: "owner", operator: "eq", value: ownerId }] } }),
    );
    assert.deepEqual(rows(filtered).slice(1).sort(), ["formula@example.com", "olgalead@example.com"]);
    const searched = await decode(await exportAs(owner, { entity: "LEAD", columns: ["email"], q: "Lovelace" }));
    assert.deepEqual(rows(searched).slice(1), ["ada@example.com"]);
  });

  await t.test("AC-DAT-012: columns and filters the list refuses are 400; other callers are refused", async () => {
    const bad = async (body, code) => {
      const res = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, code, JSON.stringify(res.body));
      return res.body.error;
    };
    const refused = await bad({ entity: "LEAD", columns: ["email", "salary"] }, "COLUMN_NOT_ALLOWED");
    assert.match(refused.details.columns, /salary/);
    await bad({ entity: "LEAD", columns: ["email", "email"] }, "INVALID_INPUT");
    await bad({ entity: "LEAD", columns: [] }, "INVALID_INPUT");
    await bad({ entity: "LEAD", columns: Array.from({ length: 51 }, (_, i) => `c${i}`) }, "INVALID_INPUT");
    await bad({ entity: "TASK", columns: ["email"] }, "INVALID_INPUT");
    await bad({ entity: "LEAD", columns: ["email"], extra: true }, "INVALID_INPUT");
    await bad({ entity: "LEAD", columns: ["email"], filter: { op: "and", children: [{ field: "nope", operator: "eq", value: "x" }] } }, "INVALID_FILTER");
    await bad({ entity: "CONTACT", columns: ["status"] }, "COLUMN_NOT_ALLOWED");
    assert.equal((await exportAs(outsider, { entity: "LEAD", columns: ["email"] })).status, 404, "another workspace");
    const unsigned = await fetch(`${base}/api/v1/workspaces/${ws.id}/exports`, {
      method: "POST",
      headers: { Cookie: cookie, "Content-Type": "application/json", Origin: origin, "X-CSRF-Token": token },
      body: JSON.stringify({ entity: "LEAD", columns: ["email"] }),
    });
    assert.equal(unsigned.status, 401);
    const foreign = await fetch(`${base}/api/v1/workspaces/${ws.id}/exports`, {
      method: "POST",
      headers: { Cookie: `${cookie}; ${owner.cookie}`, "Content-Type": "application/json", Origin: "https://evil.example", "X-CSRF-Token": token },
      body: JSON.stringify({ entity: "LEAD", columns: ["email"] }),
    });
    assert.equal(foreign.status, 403, "a foreign Origin");
  });

  await t.test("BR-DAT-011: contacts name only visible companies; deals export amounts with a currency, pipeline and stage", async () => {
    const { rows: [hidden] } = await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Hidden Ltd', $2) returning id", [ws.id, ownerId]);
    const { rows: [shared] } = await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Team Co', $2) returning id", [ws.id, repId]);
    await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id, company_id) values ($1, 'Seen', 'seen@example.com', $2, $3)", [ws.id, repId, shared.id]);
    await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id, company_id) values ($1, 'Linked', 'linked@example.com', $2, $3)", [ws.id, managerId, hidden.id]);
    const managerText = await decode(await exportAs(manager, { entity: "CONTACT", columns: ["lastName", "company"], sort: [{ field: "lastName", direction: "asc" }] }));
    assert.deepEqual(rows(managerText), ["Last name,Company", "Linked,", "Seen,Team Co"], "a company the Manager cannot see exports empty");
    const ownerText = await decode(await exportAs(owner, { entity: "CONTACT", columns: ["lastName", "company"], sort: [{ field: "lastName", direction: "asc" }] }));
    assert.deepEqual(rows(ownerText), ["Last name,Company", "Linked,Hidden Ltd", "Seen,Team Co"]);

    const created = await call("POST", T.pipelines, { path: T.pipelines.replace("{workspaceId}", ws.id), as: owner, body: { name: "Sales", stages: template } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const pipeline = created.body.data;
    const stage = pipeline.stages.find((s) => s.name === "New");
    const deal = await call("POST", T.deals, { path: T.deals.replace("{workspaceId}", ws.id), as: owner, body: { title: "+Big deal", amount: "1250.50", pipelineId: pipeline.id, stageId: stage.id } });
    assert.equal(deal.status, 201, JSON.stringify(deal.body));
    const dealText = await decode(await exportAs(owner, { entity: "DEAL", columns: ["title", "amount", "pipeline", "stage", "state"] }));
    assert.deepEqual(rows(dealText), ["Title,Amount,Currency,Pipeline,Stage,State", "'+Big deal,1250.50,EUR,Sales,New,Open"]);
  });

  let stored;
  await t.test("AC-DAT-013 AC-DAT-015: more than 5,000 rows become a stored file for its creator only, with export-ready", async () => {
    await admin.query(
      `insert into leads (workspace_id, last_name, email, owner_membership_id)
       select $1, 'Bulk ' || n, 'bulk' || n || '@example.com', $2 from generate_series(1, 5000) n`,
      [ws.id, ownerId],
    );
    const res = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body: { entity: "LEAD", columns: ["lastName", "email"] } });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    stored = res.body.data;
    assert.equal(stored.status, "RUNNING");
    assert.equal(stored.rowCount, 5004);
    assert.equal(stored.downloadable, false);
    assert.equal((await fileOf(owner, stored.id)).status, 404, "not ready yet");
    await exports.run({ workspaceId: ws.id, exportId: stored.id });
    const { rows: [job] } = await admin.query("select *, expires_at - finished_at as kept from export_jobs where id = $1", [stored.id]);
    assert.equal(job.status, "READY");
    assert.equal(job.row_count, 5004);
    assert.ok(job.byte_size > 100_000);
    assert.equal(job.kept.days, 7);
    assert.match(job.blob_key, new RegExp(`^workspaces/${ws.id}/export/${stored.id}$`));
    const { rows: [event] } = await admin.query("select * from outbox_events where workspace_id = $1 and type = 'data-transfer.export-ready'", [ws.id]);
    assert.deepEqual(event.payload, { exportId: stored.id, createdByMembershipId: ownerId, rowCount: 5004 });
    const listed = await call("GET", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data[0].id, stored.id);
    assert.equal(listed.body.data[0].downloadable, true);
    const download = await fileOf(owner, stored.id);
    assert.equal(download.status, 200);
    assert.match(download.headers.get("content-disposition"), /^attachment; filename="leads-/);
    const lines = rows(await decode(download));
    assert.equal(lines.length, 5005);
    assert.equal(lines[0], "Last name,Email");
    assert.equal(Number((await admin.query("select count(*) from audit_logs where entity_id = $1 and action = 'export.downloaded'", [stored.id])).rows[0].count), 1);
    // BR-DAT-014: only the creator, even an Admin of the same workspace gets 404; so does another workspace.
    assert.equal((await fileOf(adminUser, stored.id)).status, 404);
    assert.equal((await fileOf(manager, stored.id)).status, 404);
    assert.equal((await fileOf(rep, stored.id)).status, 403, "a Rep has no data.export");
    assert.equal((await fetch(`${base}/api/v1/workspaces/${elsewhere.id}/exports/${stored.id}/file`, { headers: { Cookie: `${cookie}; ${outsider.cookie}` } })).status, 404);
    const others = await call("GET", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: adminUser });
    assert.ok(!others.body.data.some((row) => row.id === stored.id), "others do not list it");
  });

  await t.test("BR-DAT-012: the row limit, and the hourly limit per member", async () => {
    await admin.query(
      `insert into leads (workspace_id, last_name, owner_membership_id, phone, archived_at)
       select $1, 'Old ' || n, $2, '+4420794600' || lpad(n::text, 2, '0'), now() from generate_series(1, 1000) n`,
      [ws.id, ownerId],
    );
    const res = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body: { entity: "LEAD", columns: ["lastName"], archived: "all" } });
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "EXPORT_TOO_LARGE");
    let limited;
    for (let i = 0; i < 41 && !limited; i += 1) {
      const attempt = await exportAs(loner, { entity: "COMPANY", columns: ["name"] });
      if (attempt.status === 429) limited = attempt;
      else assert.equal(attempt.status, 200);
    }
    assert.ok(limited, "the 41st export in an hour is refused");
    assert.ok(Number(limited.headers.get("retry-after")) > 0);
    assert.equal((await exportAs(manager, { entity: "COMPANY", columns: ["name"] })).status, 200, "another member is not limited");
  });

  await t.test("AC-DAT-015: an expired file is 404 and the purge deletes it; a stuck job fails; an exporter who left fails", async () => {
    await admin.query("update export_jobs set expires_at = now() - interval '1 minute' where id = $1", [stored.id]);
    assert.equal((await fileOf(owner, stored.id)).status, 404);
    const listed = await call("GET", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner });
    assert.equal(listed.body.data.find((row) => row.id === stored.id).downloadable, false);
    const large = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body: { entity: "LEAD", columns: ["email"] } });
    assert.equal(large.status, 202);
    await admin.query("update export_jobs set created_at = now() - interval '2 days' where id = $1", [large.body.data.id]);
    assert.equal(await blobs.countPrefix(ws.id), 1);
    await app.get(Purges).run();
    const states = Object.fromEntries((await admin.query("select id, status, failure_code, blob_key from export_jobs where id = any($1)", [[stored.id, large.body.data.id]])).rows.map((row) => [row.id, row]));
    assert.equal(states[stored.id].status, "EXPIRED");
    assert.equal(states[stored.id].blob_key, null);
    assert.equal(states[large.body.data.id].status, "FAILED");
    assert.equal(states[large.body.data.id].failure_code, "INTERRUPTED");
    assert.equal(await blobs.countPrefix(ws.id), 0, "the expired file is deleted");

    const leaving = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body: { entity: "LEAD", columns: ["email"] } });
    assert.equal(leaving.status, 202);
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [ownerId]);
    await exports.run({ workspaceId: ws.id, exportId: leaving.body.data.id });
    await admin.query("update workspace_memberships set role = 'OWNER' where id = $1", [ownerId]);
    const { rows: [failed] } = await admin.query("select status, failure_code, blob_key from export_jobs where id = $1", [leaving.body.data.id]);
    assert.deepEqual(failed, { status: "FAILED", failure_code: "EXPORTER_INACTIVE", blob_key: null });
    assert.equal(await blobs.countPrefix(ws.id), 0);
  });

  await t.test("RLS: no context or another workspace reads no export jobs; the app role cannot delete them", async () => {
    assert.equal(Number((await appRole.query("select count(*) from export_jobs")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal(Number((await appRole.query("select count(*) from export_jobs")).rows[0].count), 0);
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from export_jobs")).rows[0].count) > 0);
      await assert.rejects(appRole.query("delete from export_jobs"), (error) => error.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("AC-DAT-020: erasure removes export jobs and their files", async () => {
    const again = await call("POST", T.exports, { path: T.exports.replace("{workspaceId}", ws.id), as: owner, body: { entity: "LEAD", columns: ["email"] } });
    await exports.run({ workspaceId: ws.id, exportId: again.body.data.id });
    assert.equal(await blobs.countPrefix(ws.id), 1);
    const purger = app.get(Participants).find(ErasurePurgers, "data-transfer.workspace");
    await purger.prepare(ws.id);
    assert.equal(await blobs.countPrefix(ws.id), 0);
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 500));
    } while (removed > 0);
    assert.equal(Number((await admin.query("select count(*) from export_jobs where workspace_id = $1", [ws.id])).rows[0].count), 0);
  });
});
