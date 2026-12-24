import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  imports: `${W}/imports`,
  job: `${W}/imports/{jobId}`,
  mapping: `${W}/imports/{jobId}/mapping`,
  cancel: `${W}/imports/{jobId}/cancel`,
  fields: `${W}/custom-fields`,
};

const leadsCsv = [
  "First name,Surname,E-mail,Mobile,Owner,Notes",
  "Ada,Lovelace,ada@example.com,,,first",
  'Alan,Turing,alan@example.com,+44 20 7946 0000,,"likes ""tea"", chess"',
  "Grace,Hopper,,+1 212 555 0100,,",
  "Edsger,Dijkstra,edsger@example.com,,,",
  "Barbara,Liskov,barbara@example.com,,,",
  "Ken,Thompson,ken@example.com,,,sixth",
].join("\r\n");

// TC-DAT-002 AC-DAT-001 to AC-DAT-004: import jobs up to the mapping: upload and staging, refused files, permissions,
// cross-tenant and cross-member access, mapping rules, states, cancel, paging and erasure.
test("TC-DAT-002 import jobs: upload, mapping and cancel", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_imports_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const adminUser = await user("Ade Admin");
  const manager = await user("Max Manager");
  const manager2 = await user("Mia Manager");
  const rep = await user("Rae Rep");
  const former = await user("Fern Former");
  const other = await user("Otto Other");
  const ws = await workspace("Import Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: manager2, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: former, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, , managerId, , repId, formerId] = ws.memberships;
  const elsewhere = await workspace("Elsewhere", [{ user: other, role: "OWNER" }]);

  const at = (template, ids = {}, workspaceId = ws.id) =>
    template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId, ...ids }[key]));
  const form = (entity, text, name = "leads.csv") => {
    const body = new FormData();
    if (entity !== undefined) body.set("entity", entity);
    if (text !== undefined) body.set("file", new Blob([text], { type: "text/csv" }), name);
    return body;
  };
  const upload = (as, body, key = randomUUID(), workspaceId = ws.id) =>
    call("POST", T.imports, { path: at(T.imports, {}, workspaceId), as, body, headers: key === null ? {} : { "Idempotency-Key": key } });
  const get = (job, as) => call("GET", T.job, { path: at(T.job, { jobId: job.id }), as });
  const map = (job, body, as = owner) => call("PUT", T.mapping, { path: at(T.mapping, { jobId: job.id }), as, body: { expectedVersion: job.version, ...body } });
  const cancel = (job, as = owner) => call("POST", T.cancel, { path: at(T.cancel, { jobId: job.id }), as, body: { expectedVersion: job.version } });
  const jobs = async () => Number((await admin.query("select count(*) from import_jobs where workspace_id = $1", [ws.id])).rows[0].count);
  const audits = async (entityId) =>
    (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const leadMapping = [
    { index: 0, field: "firstName" },
    { index: 1, field: "lastName" },
    { index: 2, field: "email" },
    { index: 3, field: "phone" },
  ];

  const tier = await call("POST", T.fields, { path: at(T.fields), as: owner, body: { entity: "LEAD", key: "tier", label: "Tier", type: "TEXT", required: false }, headers: { "Idempotency-Key": randomUUID() } });
  assert.equal(tier.status, 201, JSON.stringify(tier.body));

  let job;
  await t.test("AC-DAT-003 a valid file creates an UPLOADED job with headers, samples, fields and a suggested mapping", async () => {
    const res = await upload(manager, form("LEAD", `\uFEFF${leadsCsv}\r\n`));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    job = res.body.data;
    assert.deepEqual(
      { status: job.status, entity: job.entity, fileName: job.fileName, rowCount: job.rowCount, version: job.version, mapping: job.mapping },
      { status: "UPLOADED", entity: "LEAD", fileName: "leads.csv", rowCount: 6, version: 1, mapping: null },
    );
    assert.deepEqual(job.headers, ["First name", "Surname", "E-mail", "Mobile", "Owner", "Notes"]);
    assert.equal(job.sampleRows.length, 5);
    assert.deepEqual(job.sampleRows[1], ["Alan", "Turing", "alan@example.com", "+44 20 7946 0000", "", 'likes "tea", chess']);
    assert.deepEqual(job.createdBy, { membershipId: managerId, name: "Max Manager" });
    assert.deepEqual(
      job.suggestedMapping.columns.map((column) => column.field),
      ["firstName", "lastName", "email", "phone", "owner", null],
    );
    const keys = job.fields.map((field) => field.key);
    assert.ok(keys.includes("custom.tier"), keys.join());
    assert.deepEqual(job.fields.filter((field) => field.required).map((field) => field.key), ["lastName"]);
    assert.deepEqual(job.groups, [{ fields: ["email", "phone"], message: "Enter an email address or a phone number." }]);
    const staged = await admin.query("select row_no, cells, verdict from import_rows where job_id = $1 order by row_no", [job.id]);
    assert.equal(staged.rowCount, 6);
    assert.deepEqual(staged.rows[5], { row_no: 6, cells: ["Ken", "Thompson", "ken@example.com", "", "", "sixth"], verdict: null });
    assert.deepEqual(await audits(job.id), [{ action: "import.uploaded", changes: { fileName: "leads.csv", entity: "LEAD", rowCount: 6 } }]);
    // The bytes are stored nowhere: the idempotency record keeps the job's ID only.
    const { rows: [key] } = await admin.query("select response_body from idempotency_keys where operation = 'createImport'");
    assert.deepEqual(key.response_body, { id: job.id });
  });

  await t.test("Idempotency-Key: a repeat returns the same job; the key with another file is 409; no key is 400", async () => {
    const key = randomUUID();
    const first = await upload(owner, form("COMPANY", "Company,Website\nAcme,acme.test\n", "companies.csv"), key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const again = await upload(owner, form("COMPANY", "Company,Website\nAcme,acme.test\n", "companies.csv"), key);
    assert.equal(again.status, 201);
    assert.equal(again.body.data.id, first.body.data.id);
    assert.deepEqual(first.body.data.suggestedMapping.columns, [{ index: 0, field: "name" }, { index: 1, field: "website" }]);
    assert.equal((await upload(owner, form("COMPANY", "Company,Website\nOther,other.test\n", "companies.csv"), key)).status, 409);
    const missing = await upload(owner, form("LEAD", leadsCsv), null);
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    assert.equal(await jobs(), 2);
  });

  await t.test("AC-DAT-001 refused files are 400 FILE_INVALID with the reason and line, and create no job", async () => {
    const before = await jobs();
    const cases = [
      [new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0xe9]), { reason: "NOT_UTF8" }],
      ["", { reason: "NO_HEADER" }],
      ["Name,Email\n", { reason: "NO_ROWS" }],
      ["Name,Email\nAda,ada@example.com\nAlan\n", { reason: "MALFORMED_ROW", line: "3" }],
      [`${Array.from({ length: 101 }, (_, i) => `c${i}`).join(",")}\n${",".repeat(100)}`, { reason: "TOO_MANY_COLUMNS" }],
      [`Last name\n${Array.from({ length: 10_001 }, (_, i) => `n${i}`).join("\n")}`, { reason: "TOO_MANY_ROWS" }],
      [new Uint8Array(5 * 1024 * 1024 + 1).fill(0x61), { reason: "TOO_LARGE" }],
    ];
    for (const [content, details] of cases) {
      const res = await upload(manager, form("LEAD", content));
      assert.equal(res.status, 400, JSON.stringify(details));
      assert.equal(res.body.error.code, "FILE_INVALID");
      assert.deepEqual(res.body.error.details, details);
    }
    assert.equal(await jobs(), before);
  });

  await t.test("Negative: not multipart, a missing or unknown entity, no file, extra parts, bad Origin", async () => {
    const json = await call("POST", T.imports, { path: at(T.imports), as: owner, body: { entity: "LEAD" }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(json.status, 400);
    for (const body of [form(undefined, leadsCsv), form("DEAL", leadsCsv), form("LEAD", undefined)]) {
      const res = await upload(owner, body);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "INVALID_INPUT");
    }
    const extra = form("LEAD", leadsCsv);
    extra.set("note", "hello");
    assert.equal((await upload(owner, extra)).status, 400);
    const twoFiles = form("LEAD", leadsCsv);
    twoFiles.append("file", new Blob(["a\n1"]), "second.csv");
    assert.equal((await upload(owner, twoFiles)).status, 400);
    const foreign = await call("POST", T.imports, {
      path: at(T.imports),
      as: owner,
      body: form("LEAD", leadsCsv),
      headers: { "Idempotency-Key": randomUUID(), Origin: "https://evil.example" },
    });
    assert.equal(foreign.status, 403);
    assert.equal(await jobs(), 2);
  });

  await t.test("AC-DAT-002 a Rep is refused; other members and workspaces see nothing", async () => {
    assert.equal((await upload(rep, form("LEAD", leadsCsv))).status, 403);
    assert.equal((await call("GET", T.imports, { path: at(T.imports), as: rep })).status, 403);
    assert.equal((await get(job, rep)).status, 403);
    assert.equal((await get(job, manager2)).status, 404);
    assert.equal((await map(job, { columns: leadMapping }, manager2)).status, 404);
    assert.equal((await cancel(job, manager2)).status, 404);
    assert.equal((await call("GET", T.job, { path: at(T.job, { jobId: job.id }, elsewhere.id), as: other })).status, 404);
    assert.equal((await call("GET", T.job, { path: at(T.job, { jobId: job.id }), as: other })).status, 404);
    assert.equal((await get(job, owner)).status, 200);
    assert.equal((await get(job, adminUser)).status, 200);
    // An Owner reads another member's import but only its creator maps it.
    assert.equal((await map(job, { columns: leadMapping }, owner)).status, 403);
    // RLS: the application role sees no import of another workspace.
    assert.equal(Number((await appRole.query("select count(*) from import_jobs")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal(Number((await appRole.query("select count(*) from import_jobs")).rows[0].count), 0);
      assert.equal(Number((await appRole.query("select count(*) from import_rows")).rows[0].count), 0);
      await assert.rejects(appRole.query("delete from import_rows"), (error) => error.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("listImports: own jobs for a Manager, all for an Owner, keyset pages, bad cursor", async () => {
    const mine = await call("GET", T.imports, { path: at(T.imports), as: manager });
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body.data.map((row) => row.id), [job.id]);
    assert.equal((await call("GET", T.imports, { path: at(T.imports), as: manager2 })).body.data.length, 0);
    const first = await call("GET", T.imports, { path: `${at(T.imports)}?limit=1`, as: owner });
    assert.equal(first.body.data.length, 1);
    assert.ok(first.body.nextCursor);
    const second = await call("GET", T.imports, { path: `${at(T.imports)}?limit=1&cursor=${first.body.nextCursor}`, as: owner });
    assert.equal(second.body.data.length, 1);
    assert.notEqual(second.body.data[0].id, first.body.data[0].id);
    assert.equal(second.body.nextCursor, null);
    assert.equal((await call("GET", T.imports, { path: `${at(T.imports)}?cursor=nope`, as: owner })).status, 400);
    assert.equal((await call("GET", T.imports, { path: `${at(T.imports)}?limit=0`, as: owner })).status, 400);
    assert.equal((await call("GET", T.imports, { path: `${at(T.imports)}?other=1`, as: owner })).status, 400);
  });

  await t.test("AC-DAT-004 incomplete or invalid mappings are refused and the job stays UPLOADED", async () => {
    const expect = async (body, code, as = manager) => {
      const res = await map(job, body, as);
      assert.equal(res.status, code === "FORBIDDEN" ? 403 : 400, JSON.stringify(res.body));
      assert.equal(res.body.error.code, code);
      return res.body.error.details;
    };
    assert.deepEqual(await expect({ columns: [{ index: 2, field: "email" }] }, "MAPPING_INCOMPLETE"), { lastName: "Map a column to Last name." });
    assert.deepEqual(await expect({ columns: [{ index: 1, field: "lastName" }] }, "MAPPING_INCOMPLETE"), {
      "email|phone": "Enter an email address or a phone number.",
    });
    await expect({ columns: [...leadMapping, { index: 5, field: "email" }] }, "MAPPING_INVALID");
    await expect({ columns: [...leadMapping, { index: 5, field: "companyId" }] }, "MAPPING_INVALID");
    await expect({ columns: [...leadMapping, { index: 6, field: null }] }, "MAPPING_INVALID");
    await expect({ columns: leadMapping, defaultOwnerMembershipId: ownerId }, "OWNER_NOT_ALLOWED");
    await expect({ columns: leadMapping, createMissingCompanies: true }, "MAPPING_INVALID");
    assert.equal((await map(job, { columns: leadMapping, extra: 1 }, manager)).status, 400);
    assert.equal((await map(job, { columns: "all" }, manager)).status, 400);
    const current = (await get(job, manager)).body.data;
    assert.deepEqual({ status: current.status, version: current.version }, { status: "UPLOADED", version: 1 });
  });

  await t.test("BR-DAT-004 and BR-DAT-005 a valid mapping moves to MAPPED; stale versions are 409", async () => {
    const mapped = await map(job, { columns: [...leadMapping, { index: 4, field: "owner" }, { index: 5, field: "custom.tier" }] }, manager);
    assert.equal(mapped.status, 200, JSON.stringify(mapped.body));
    assert.deepEqual(
      { status: mapped.body.data.status, version: mapped.body.data.version, mapping: mapped.body.data.mapping },
      {
        status: "MAPPED",
        version: 2,
        mapping: {
          columns: [...leadMapping, { index: 4, field: "owner" }, { index: 5, field: "custom.tier" }],
          defaultOwnerMembershipId: null,
          createMissingCompanies: false,
        },
      },
    );
    assert.equal((await map(job, { columns: leadMapping }, manager)).status, 409);
    job = mapped.body.data;
    // A Manager may name themself as the default owner.
    const self = await map(job, { columns: leadMapping, defaultOwnerMembershipId: managerId }, manager);
    assert.equal(self.status, 200, JSON.stringify(self.body));
    job = self.body.data;
  });

  await t.test("BR-DAT-005 and BR-DAT-006 an Owner chooses an active default owner and may create companies for contacts", async () => {
    const contacts = await upload(owner, form("CONTACT", "First,Last,Email,Company\nAda,Lovelace,ada@example.com,Analytical\n", "contacts.csv"));
    assert.equal(contacts.status, 201, JSON.stringify(contacts.body));
    const contactJob = contacts.body.data;
    assert.deepEqual(contactJob.suggestedMapping.columns.map((column) => column.field), ["firstName", "lastName", "email", "company"]);
    const columns = contactJob.suggestedMapping.columns;
    for (const membershipId of [formerId, randomUUID()]) {
      const res = await map(contactJob, { columns, defaultOwnerMembershipId: membershipId });
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "OWNER_NOT_ALLOWED");
    }
    const res = await map(contactJob, { columns, defaultOwnerMembershipId: repId, createMissingCompanies: true });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.mapping, { columns, defaultOwnerMembershipId: repId, createMissingCompanies: true });
    // A Manager may not create companies.
    const managerContacts = await upload(manager, form("CONTACT", "Last,Phone\nHopper,+1 212 555 0100\n", "c.csv"));
    const managed = await map(managerContacts.body.data, { columns: managerContacts.body.data.suggestedMapping.columns, createMissingCompanies: true }, manager);
    assert.equal(managed.status, 403);
    const adminRes = await map(managerContacts.body.data, { columns: managerContacts.body.data.suggestedMapping.columns }, adminUser);
    assert.equal(adminRes.status, 403);
  });

  await t.test("BR-DAT-002 remapping a VALIDATED job returns it to MAPPED and clears its verdicts", async () => {
    await admin.query("update import_jobs set status = 'VALIDATED', ready_count = 5, error_count = 1 where id = $1", [job.id]);
    await admin.query("update import_rows set verdict = 'ERROR', error_code = 'INVALID', error_field = 'email', warnings = '{X}' where job_id = $1", [job.id]);
    const res = await map(job, { columns: leadMapping }, manager);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      { status: res.body.data.status, ready: res.body.data.readyCount, errors: res.body.data.errorCount },
      { status: "MAPPED", ready: 0, errors: 0 },
    );
    const { rows } = await admin.query("select count(*) from import_rows where job_id = $1 and (verdict is not null or error_code is not null or warnings <> '{}')", [job.id]);
    assert.equal(rows[0].count, "0");
    job = res.body.data;
  });

  await t.test("cancelImport: creator, Owner or Admin; never while validating or committing; final", async () => {
    const busy = (await upload(manager, form("LEAD", leadsCsv))).body.data;
    for (const status of ["VALIDATING", "COMMITTING"]) {
      await admin.query("update import_jobs set status = $2 where id = $1", [busy.id, status]);
      const res = await cancel(busy, manager);
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, "INVALID_TRANSITION");
    }
    assert.equal((await cancel({ ...job, version: 1 }, manager)).status, 409);
    const res = await cancel(job, adminUser);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.status, "CANCELLED");
    assert.ok(res.body.data.finishedAt);
    assert.deepEqual((await audits(job.id)).map((row) => row.action), ["import.uploaded", "import.cancelled"]);
    const again = await cancel(res.body.data, manager);
    assert.equal(again.body.error.code, "INVALID_TRANSITION");
    const remap = await map(res.body.data, { columns: leadMapping }, manager);
    assert.equal(remap.status, 409);
  });

  await t.test("REQ-DAT erasure: the purger removes the workspace's jobs and rows", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "data-transfer.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 100));
    } while (removed > 0);
    for (const table of ["import_jobs", "import_rows"]) {
      assert.equal(Number((await admin.query(`select count(*) from ${table} where workspace_id = $1`, [ws.id])).rows[0].count), 0, table);
    }
  });
});
