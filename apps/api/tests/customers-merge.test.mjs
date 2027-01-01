import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Merges } from "../dist/customers/merges.js";
import { Participants, PurgeParticipants, WorkspaceErasure } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  contactPreview: `${W}/contacts/merge/preview`,
  contactMerge: `${W}/contacts/merge`,
  companyMerge: `${W}/companies/merge`,
  companyPreview: `${W}/companies/merge/preview`,
  merge: `${W}/merges/{jobId}`,
  undo: `${W}/merges/{jobId}/undo`,
  contact: `${W}/contacts/{contactId}`,
  contactRestore: `${W}/contacts/{contactId}/restore`,
  fields: `${W}/custom-fields`,
  pipelines: `${W}/pipelines`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-CUS-009 AC-CUS-033 to AC-CUS-038: merge of contacts and companies: eligibility, field resolution and email
// uniqueness, re-pointing through every participant, tombstone and audit, resume, concurrency, undo and its conflicts.
test("TC-CUS-009 merge contacts and companies", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_customers_merge_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const merges = app.get(Merges);
  const participants = app.get(Participants);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const stranger = await user("Sam Stranger");
  const outsider = await user("Otis Out");
  const ws = await workspace("Merge Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: stranger, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, , managerId, repId, strangerId] = ws.memberships;
  const { rows: [north] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, north.id, membershipId, isManager]);
  }
  const path = (tpl, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), tpl);
  const key = () => randomUUID().replaceAll("-", "");
  const mergeContacts = (as, body, idem = key()) =>
    call("POST", T.contactMerge, { path: path(T.contactMerge), as, body, headers: idem === null ? {} : { "Idempotency-Key": idem } });
  const getJob = (as, jobId) => call("GET", T.merge, { path: path(T.merge, { jobId }), as });
  const undo = (as, jobId) => call("POST", T.undo, { path: path(T.undo, { jobId }), as });
  const contact = async (fields) => {
    const cols = Object.keys(fields);
    const { rows: [row] } = await admin.query(
      `insert into contacts (workspace_id, ${cols.join(", ")}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")}) returning id, version`,
      [ws.id, ...Object.values(fields)],
    );
    return row;
  };
  const one = async (query, params) => (await admin.query(query, params)).rows[0];

  // A custom field, tags, a pipeline with deals, and references on the loser.
  const field = await call("POST", T.fields, {
    path: path(T.fields),
    as: owner,
    body: { entity: "CONTACT", key: "code", label: "Code", type: "TEXT", required: false },
    headers: { "Idempotency-Key": key() },
  });
  assert.equal(field.status, 201, JSON.stringify(field.body));
  const fieldId = field.body.data.id;
  const [tagA, tagB] = [randomUUID(), randomUUID()];
  const kept = await contact({ first_name: "Ann", last_name: "Kept", email: "ann@old.test", phone: "+14155550100", owner_membership_id: repId, tag_ids: `{${tagA}}` });
  const gone = await contact({
    first_name: "Ann",
    last_name: "Duplicate",
    email: "ann@new.test",
    job_title: "Buyer",
    owner_membership_id: repId,
    tag_ids: `{${tagA},${tagB}}`,
    custom_values: JSON.stringify({ [fieldId]: "B-7" }),
  });
  const hidden = await contact({ first_name: "Hid", last_name: "Den", email: "hid@den.test", owner_membership_id: strangerId });
  const archived = await contact({ first_name: "Arch", last_name: "Ived", email: "arch@ived.test", owner_membership_id: repId, archived_at: new Date() });
  const { rows: [company] } = await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Atlas', $2) returning id, version", [ws.id, repId]);

  const created = await call("POST", T.pipelines, { path: path(T.pipelines), as: owner, body: { name: "Sales", stages: template } });
  const pipeline = created.body.data;
  const stage = pipeline.stages.find((s) => s.name === "New").id;
  const deal = async (title, companyId = null) =>
    (await one("insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, company_id) values ($1, $2, $3, $4, 100, $5, 1024, $6) returning id", [
      ws.id, pipeline.id, stage, title, repId, companyId,
    ])).id;
  const d1 = await deal("Only the duplicate");
  const d2 = await deal("Both of them");
  await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id, is_primary) values ($1, $2, $3, true)", [ws.id, d1, gone.id]);
  await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id, is_primary) values ($1, $2, $3, false), ($1, $2, $4, true)", [ws.id, d2, kept.id, gone.id]);
  const activity = (await one("insert into activities (workspace_id, type, subject, occurred_at, contact_id, author_membership_id) values ($1, 'NOTE', 'Met', now(), $2, $3) returning id", [ws.id, gone.id, repId])).id;
  const task = (await one("insert into tasks (workspace_id, title, due_at, contact_id, assignee_membership_id) values ($1, 'Call', now() + interval '1 day', $2, $3) returning id", [ws.id, gone.id, repId])).id;
  const lead = (await one(
    "insert into leads (workspace_id, first_name, last_name, owner_membership_id, status, converted_at, converted_contact_id) values ($1, 'Ann', 'Lead', $2, 'CONVERTED', now(), $3) returning id",
    [ws.id, repId, gone.id],
  )).id;

  const body = (over = {}) => ({
    survivorId: kept.id,
    loserId: gone.id,
    resolution: { email: "LOSER", jobTitle: "LOSER", "customFields.code": "LOSER", firstName: "SURVIVOR" },
    expectedVersions: { survivor: kept.version, loser: gone.version },
    ...over,
  });

  await t.test("AC-CUS-034: refusals change nothing", async () => {
    for (const [as, input, status, code] of [
      [rep, body(), 403, "FORBIDDEN"],
      [manager, body({ loserId: hidden.id }), 404, "NOT_FOUND"],
      [owner, body({ loserId: archived.id }), 409, "MERGE_NOT_ALLOWED"],
      [owner, body({ loserId: company.id }), 409, "MERGE_NOT_ALLOWED"],
      [owner, body({ loserId: kept.id }), 400, "INVALID_INPUT"],
      [owner, body({ resolution: { colour: "LOSER" } }), 400, "INVALID_INPUT"],
      [owner, body({ resolution: { "customFields.nope": "LOSER" } }), 400, "INVALID_INPUT"],
      [owner, body({ expectedVersions: { survivor: kept.version + 1, loser: gone.version } }), 409, "VERSION_CONFLICT"],
      [owner, { ...body(), extra: 1 }, 400, "INVALID_INPUT"],
      [outsider, body(), 404, "NOT_FOUND"],
    ]) {
      const res = await mergeContacts(as, input);
      assert.equal(res.status, status, JSON.stringify(input));
      assert.equal(res.body.error.code, code, JSON.stringify(res.body));
    }
    const nokey = await mergeContacts(owner, body(), null);
    assert.equal(nokey.status, 400);
    assert.equal(nokey.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    const kinds = await mergeContacts(owner, body({ loserId: company.id }));
    assert.equal(kinds.body.error.details.reason, "DIFFERENT_KINDS");
    assert.equal(await count("select count(*) from merge_jobs"), 0);
    assert.equal(await count("select count(*) from contacts where archived_reason is not null"), 0);
  });

  let job;
  await t.test("AC-CUS-033: the survivor holds the chosen values, the tag union and the loser's email", async () => {
    const preview = await call("POST", T.contactPreview, { path: path(T.contactPreview), as: manager, body: { survivorId: kept.id, loserId: gone.id } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.data.survivor.email, "ann@old.test");
    assert.equal(preview.body.data.loser.customFields.code, "B-7");
    const counted = Object.fromEntries(preview.body.data.counts.map((c) => [c.participant, c.count]));
    assert.deepEqual(counted, { "calendar.contact-meetings": 0, "communication.contact-consent-history": 0, "communication.contact-consents": 0, "communication.contact-conversations": 0, "engagement.contact-activities": 1, "engagement.contact-tasks": 1, "files.contact-files": 0, "leads.converted-contacts": 1, "sales-operations.quotes": 0, "sales.deal-contacts": 2, "support.requesters": 0 });

    const idem = key();
    const res = await mergeContacts(manager, body(), idem);
    assert.equal(res.status, 202, JSON.stringify(res.body));
    job = res.body.data;
    assert.equal(job.status, "RUNNING");
    const again = await mergeContacts(manager, body(), idem);
    assert.equal(again.status, 202);
    assert.equal(again.body.data.id, job.id, "the same key answers the same merge");
    const changed = await mergeContacts(manager, body({ resolution: {} }), idem);
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error.code, "IDEMPOTENCY_CONFLICT");

    const survivor = await one("select first_name, email, job_title, tag_ids, custom_values, version from contacts where id = $1", [kept.id]);
    assert.equal(survivor.email, "ann@new.test", "the loser's email, without a uniqueness error");
    assert.equal(survivor.job_title, "Buyer");
    assert.equal(survivor.first_name, "Ann");
    assert.deepEqual(survivor.tag_ids, [tagA, tagB]);
    assert.equal(survivor.custom_values[fieldId], "B-7");
  });

  await t.test("AC-CUS-035: every reference points at the survivor; a duplicate deal contact collapses", async () => {
    await merges.run({ workspaceId: ws.id, jobId: job.id });
    const done = (await getJob(manager, job.id)).body.data;
    assert.equal(done.status, "COMPLETED");
    assert.equal(done.undoable, true);
    for (const c of done.counts) assert.equal(c.moved, c.preview, `${c.participant}: the counts match the preview`);
    assert.deepEqual(
      (await admin.query("select deal_id, contact_id, is_primary from deal_contacts order by deal_id = $1 desc", [d1])).rows,
      [
        { deal_id: d1, contact_id: kept.id, is_primary: true },
        { deal_id: d2, contact_id: kept.id, is_primary: true },
      ],
      "one row per deal; the primary flag passed to the survivor",
    );
    assert.equal((await one("select contact_id from activities where id = $1", [activity])).contact_id, kept.id);
    assert.equal((await one("select contact_id from tasks where id = $1", [task])).contact_id, kept.id);
    assert.equal((await one("select converted_contact_id from leads where id = $1", [lead])).converted_contact_id, kept.id);
  });

  await t.test("AC-CUS-037: the merged contact points at the survivor; both are audited with choices and counts", async () => {
    const read = await call("GET", T.contact, { path: path(T.contact, { contactId: gone.id }), as: owner });
    assert.equal(read.status, 200);
    assert.equal(read.body.data.mergedIntoId, kept.id);
    assert.ok(read.body.data.archivedAt);
    assert.equal((await one("select archived_reason from contacts where id = $1", [gone.id])).archived_reason, "MERGED");
    const restore = await call("POST", T.contactRestore, { path: path(T.contactRestore, { contactId: gone.id }), as: owner, body: { expectedVersion: read.body.data.version } });
    assert.equal(restore.status, 409);
    assert.equal(restore.body.error.code, "MERGED");
    const again = await mergeContacts(owner, body({ expectedVersions: { survivor: kept.version + 1, loser: gone.version + 1 } }));
    assert.equal(again.status, 409);
    assert.equal(again.body.error.details.reason, "MERGED");
    const { rows } = await admin.query("select entity_id, changes from audit_logs where action = 'contact.merged' order by entity_id");
    assert.deepEqual(rows.map((r) => r.entity_id).sort(), [kept.id, gone.id].sort());
    for (const row of rows) {
      assert.equal(row.changes.mergeJobId, job.id);
      assert.equal(row.changes.resolution.email, "LOSER");
      assert.equal(row.changes.counts["sales.deal-contacts"], 2);
      assert.ok(!JSON.stringify(row.changes).includes("ann@new.test"), "values are not audited");
    }
  });

  await t.test("AC-CUS-038: undo asks for the right to merge both records now, not when they were merged", async () => {
    const unchanged = async (why) => {
      assert.equal((await undo(manager, job.id)).status, 403, why);
      assert.equal((await one("select status from merge_jobs where id = $1", [job.id])).status, "COMPLETED");
    };
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [managerId]);
    await unchanged("a Rep merges nothing");
    await admin.query("update workspace_memberships set role = 'MANAGER' where id = $1", [managerId]);
    for (const id of [kept.id, gone.id]) {
      await admin.query("update contacts set owner_membership_id = $2 where id = $1", [id, strangerId]);
      await unchanged("one of them is out of reach");
      await admin.query("update contacts set owner_membership_id = $2 where id = $1", [id, repId]);
    }
  });

  await t.test("AC-CUS-038: undo puts everything back", async () => {
    assert.equal((await getJob(stranger, job.id)).status, 403, "a Rep has no merge permission");
    assert.equal((await getJob(owner, job.id)).status, 200, "an Owner reads any merge");
    const res = await undo(manager, job.id);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.status, "UNDONE");
    assert.equal(res.body.data.undoable, false);
    const loser = await one("select archived_at, archived_reason, merged_into_id, email from contacts where id = $1", [gone.id]);
    assert.deepEqual(loser, { archived_at: null, archived_reason: null, merged_into_id: null, email: "ann@new.test" });
    const survivor = await one("select email, job_title, tag_ids, custom_values from contacts where id = $1", [kept.id]);
    assert.equal(survivor.email, "ann@old.test");
    assert.equal(survivor.job_title, null);
    assert.deepEqual(survivor.tag_ids, [tagA]);
    assert.equal(survivor.custom_values[fieldId], undefined);
    assert.deepEqual(
      (await admin.query("select deal_id, contact_id, is_primary from deal_contacts where deal_id = $1 order by is_primary", [d2])).rows,
      [
        { deal_id: d2, contact_id: kept.id, is_primary: false },
        { deal_id: d2, contact_id: gone.id, is_primary: true },
      ],
    );
    assert.equal((await one("select contact_id from deal_contacts where deal_id = $1", [d1])).contact_id, gone.id);
    assert.equal((await one("select contact_id from activities where id = $1", [activity])).contact_id, gone.id);
    assert.equal((await one("select converted_contact_id from leads where id = $1", [lead])).converted_contact_id, gone.id);
    assert.equal(await count("select count(*) from audit_logs where action = 'contact.merge-undone'"), 2);
    const twice = await undo(owner, job.id);
    assert.equal(twice.status, 409);
  });

  /** Merges kept and gone again and runs it; returns the finished job. */
  async function mergeAgain() {
    const versions = await admin.query("select id, version from contacts where id = any($1)", [[kept.id, gone.id]]);
    const v = Object.fromEntries(versions.rows.map((r) => [r.id, r.version]));
    const res = await mergeContacts(owner, body({ resolution: {}, expectedVersions: { survivor: v[kept.id], loser: v[gone.id] } }));
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await merges.run({ workspaceId: ws.id, jobId: res.body.data.id });
    return (await getJob(owner, res.body.data.id)).body.data;
  }

  await t.test("AC-CUS-038: after a change or after the window, undo is refused", async () => {
    const done = await mergeAgain();
    await admin.query("update activities set subject = 'Edited', version = version + 1 where id = $1", [activity]);
    let res = await undo(owner, done.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "MERGE_UNDO_CONFLICT");
    assert.equal((await one("select contact_id from activities where id = $1", [activity])).contact_id, kept.id, "nothing was put back");

    await admin.query("update merge_jobs set undo_until = now() - interval '1 minute' where id = $1", [done.id]);
    res = await undo(owner, done.id);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "UNDO_EXPIRED");
    assert.equal((await getJob(owner, done.id)).body.data.undoable, false);

    // The daily purge forgets the undo data of that merge only.
    const purge = participants.find(PurgeParticipants, "customers.merge-undo");
    let removed;
    do removed = await purge.purgeExpired(100);
    while (removed > 0);
    assert.equal(await count("select count(*) from merge_moves where job_id = $1", [done.id]), 0);
    assert.equal((await one("select survivor_snapshot from merge_jobs where id = $1", [done.id])).survivor_snapshot, null);
    assert.ok((await count("select count(*) from merge_moves where job_id = $1", [job.id])) > 0, "a fresh merge's moves stay");
  });

  await t.test("AC-CUS-036: a company merge interrupted mid-way resumes and moves each row once", async () => {
    const { rows: [survivorCo] } = await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Atlas Freight Partners', $2) returning id, version", [ws.id, ownerId]);
    const { rows: [loserCo] } = await admin.query("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Atlas Freight', 'atlas.test', $2) returning id, version", [ws.id, ownerId]);
    const { rows: members } = await admin.query(
      "insert into contacts (workspace_id, first_name, last_name, company_id, owner_membership_id) select $1, 'C', n::text, $2, $3 from generate_series(1, 450) n returning id",
      [ws.id, loserCo.id, ownerId],
    );
    await deal("Atlas deal", loserCo.id);
    const ids = members.map((r) => r.id).sort();
    const preview = await call("POST", T.companyPreview, { path: path(T.companyPreview), as: owner, body: { survivorId: survivorCo.id, loserId: loserCo.id } });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const res = await call("POST", T.companyMerge, {
      path: path(T.companyMerge),
      as: owner,
      body: { survivorId: survivorCo.id, loserId: loserCo.id, resolution: { domain: "LOSER" }, expectedVersions: { survivor: survivorCo.version, loser: loserCo.version } },
      headers: { "Idempotency-Key": key() },
    });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const jobId = res.body.data.id;
    assert.equal((await one("select domain from companies where id = $1", [survivorCo.id])).domain, "atlas.test");
    await admin.query(`create function merge_fault() returns trigger language plpgsql as $$
      begin if old.id = '${ids[300]}' then raise exception 'simulated crash'; end if; return new; end $$`);
    await admin.query("create trigger merge_fault before update on contacts for each row execute function merge_fault()");
    try {
      await merges.run({ workspaceId: ws.id, jobId });
    } finally {
      await admin.query("drop trigger merge_fault on contacts");
      await admin.query("drop function merge_fault()");
    }
    const failed = (await getJob(owner, jobId)).body.data;
    assert.equal(failed.status, "FAILED");
    assert.equal(failed.failureCode, "INTERRUPTED");
    assert.equal(await count("select count(*) from contacts where company_id = $1", [survivorCo.id]), 200);
    assert.equal((await undo(owner, jobId)).status, 409, "no undo before it completes");

    const queued = [];
    const schedule = merges.schedule;
    merges.schedule = async (row) => {
      queued.push(row.id);
    };
    try {
      await merges.recover();
    } finally {
      merges.schedule = schedule;
    }
    assert.deepEqual(queued, [jobId], "recovery queues the failed merge again");
    await merges.run({ workspaceId: ws.id, jobId });
    await merges.run({ workspaceId: ws.id, jobId });
    const done = (await getJob(owner, jobId)).body.data;
    assert.equal(done.status, "COMPLETED");
    assert.equal(done.counts.find((c) => c.participant === "customers.company-contacts").moved, 450);
    assert.equal(done.counts.find((c) => c.participant === "sales.deals").moved, 1);
    assert.equal(await count("select count(*) from contacts where company_id = $1", [loserCo.id]), 0);
    assert.equal(await count("select count(*) from merge_moves where job_id = $1 and participant = 'customers.company-contacts'", [jobId]), 450);
  });

  await t.test("concurrency: two merges of the same record, one wins", async () => {
    const a = await contact({ first_name: "X", last_name: "One", email: "x1@test.test", owner_membership_id: ownerId });
    const b = await contact({ first_name: "X", last_name: "Two", email: "x2@test.test", owner_membership_id: ownerId });
    const c = await contact({ first_name: "X", last_name: "Three", email: "x3@test.test", owner_membership_id: ownerId });
    const both = await Promise.all([
      mergeContacts(owner, { survivorId: a.id, loserId: b.id, resolution: {}, expectedVersions: { survivor: a.version, loser: b.version } }),
      mergeContacts(adminUser, { survivorId: c.id, loserId: b.id, resolution: {}, expectedVersions: { survivor: c.version, loser: b.version } }),
    ]);
    assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
    const winner = both.find((r) => r.status === 202).body.data;
    assert.equal((await getJob(manager, winner.id)).status, 404, "a Manager sees only their own merges");
    await merges.run({ workspaceId: ws.id, jobId: winner.id });
  });

  await t.test("tenancy: RLS, no DELETE, erasure", async () => {
    assert.equal(Number((await appRole.query("select count(*) from merge_jobs")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal(Number((await appRole.query("select count(*) from merge_jobs")).rows[0].count), 0);
      assert.equal(Number((await appRole.query("select count(*) from merge_moves")).rows[0].count), 0);
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from merge_jobs")).rows[0].count) > 0);
      await appRole.query("savepoint s");
      await assert.rejects(appRole.query("delete from merge_jobs"), (error) => error.code === "42501");
      await appRole.query("rollback to savepoint s");
      const moves = await appRole.query("delete from merge_moves");
      assert.equal(moves.rowCount, 0, "the app deletes no moves in a workspace's context");
    } finally {
      await appRole.query("rollback");
    }
    // A survivor of one merge and a loser of the next: records go before the ones they were merged into.
    assert.ok((await count("select count(*) from contacts where workspace_id = $1 and merged_into_id is not null", [ws.id])) > 0);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() where id = $1", [ws.id]);
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.equal(await count("select count(*) from contacts where workspace_id = $1", [ws.id]), 0);
    assert.equal(await count("select count(*) from merge_jobs where workspace_id = $1", [ws.id]), 0);
    assert.equal(await count("select count(*) from merge_moves where workspace_id = $1", [ws.id]), 0);
  });
});
