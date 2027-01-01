import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BusinessStatistics } from "../dist/operator-console/statistics.js";
import { Purges } from "../dist/platform/public.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { client } from "./stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const NOTE = "Sent mail to a bought list. May return with a signed list policy.";
const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));

// TC-OPS-006 TC-OPS-020: the businesses an administrator sees, and what a suspension closes and leaves open.
test("TC-OPS-006 TC-OPS-020 businesses, daily counts, suspend and reactivate", async (t) => {
  const blobs = mkdtempSync(join(tmpdir(), "folio-businesses-"));
  process.env.BLOB_DIR = blobs;
  process.env.SUPPORT_EMAIL = "support@folio.test";
  t.after(() => {
    delete process.env.BLOB_DIR;
    delete process.env.SUPPORT_EMAIL;
    rmSync(blobs, { recursive: true, force: true });
  });
  const { app, admin, count, operator, entries, user, workspace, liftLimits } = await startConsole(t, "folio_operator_businesses_test");
  const crm = await client(await app.getUrl());
  const at = (template, id, more = {}) => template.replace("{workspaceId}", id).replace(/\{(\w+)\}/g, (_, name) => more[name] ?? randomUUID());

  const viewer = await operator("Read-only Admin");
  const mina = await operator("Security Admin", "Mina Hart");
  const omar = await operator("Security Admin", "Omar Diaz");
  const support = await operator("Support Admin");

  await sellPlan(admin, { code: "starter", name: "Starter", price: 1900, entitlements: { seats: 3, storage_bytes: 1000 }, sample: true });
  await sellPlan(admin, { code: "growth", name: "Growth", interval: "YEAR", price: 49000, entitlements: { seats: 50, campaign_emails_month: 1000 }, sample: true });
  const olga = await user("Olga Owner", "olga@northwind.test");
  const ada = await user("Ada Admin", "ada@northwind.test");
  const rae = await user("Rae Rep", "rae@northwind.test");
  const gone = await user("Gil Gone", "gil@northwind.test");
  const finn = await user("Finn Founder", "finn@fabrikam.test");
  const stranger = await user("Stan Stranger");
  const north = await workspace("Northwind Studio", [{ user: olga, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: rae, role: "REP" }, { user: gone, role: "REP", status: "DEACTIVATED" }]);
  const fabrikam = await workspace("Fabrikam, \"Ltd\"", [{ user: finn, role: "OWNER" }, { user: rae, role: "REP" }]);
  const contoso = await workspace("Contoso", [{ user: finn, role: "OWNER" }]);
  const closing = await workspace("Closing Co", [{ user: finn, role: "OWNER" }]);
  const day = (n) => new Date(Date.now() + n * 86_400_000);
  const subscribe = (ws, plan, state, extra = {}) => subscribeTo(admin, ws.id, plan, state, { seats: 5, ...extra });
  await subscribe(north, "growth", "ACTIVE", { period: day(20) });
  await subscribe(fabrikam, "starter", "TRIALING", { trial: day(3) });
  await subscribe(contoso, "starter", "PAST_DUE", { grace: day(-1) });
  await admin.query("update workspaces set created_at = '2026-01-15T23:59:59Z' where id = $1", [contoso.id]);
  await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [closing.id, closing.memberships[0]]);

  const B = "businesses/{businessId}";
  const get = (id, part = "", who = viewer, query = "") => who.call("GET", `${B}${part}`, { path: `businesses/${id}${part}${query}` });
  const list = async (query = "", who = viewer) => {
    const res = await who.call("GET", "businesses", { path: `businesses${query}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const names = async (query) => (await list(query)).data.map((row) => row.name);
  const versionOf = async (id) => (await get(id)).body.data.version;
  const suspend = async (ws, name, { who = mina, ...body } = {}) =>
    who.call("POST", `${B}/suspend`, { path: `businesses/${ws.id}/suspend`, body: { version: body.version ?? (await versionOf(ws.id)), category: "TERMS_VIOLATION", reason: NOTE, confirmName: name, ...body } });
  const reactivate = async (ws, { who = mina, ...body } = {}) =>
    who.call("POST", `${B}/reactivate`, { path: `businesses/${ws.id}/reactivate`, body: { version: body.version ?? (await versionOf(ws.id)), reason: "The list policy arrived.", ...body } });
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

  await t.test("AC-OPS-025 the list shows each business with its owner, plan and members, and filters and sorts it", async () => {
    const all = await list("?sort=name");
    assert.deepEqual([all.total, all.more], [4, false]);
    assert.deepEqual(all.data.map((row) => [row.name, row.status, row.owner?.email, row.members, row.planName, row.subscription]), [
      ["Closing Co", "ERASING", "finn@fabrikam.test", 1, null, null],
      ["Contoso", "ACTIVE", "finn@fabrikam.test", 1, "Starter", "LOCKED"],
      ["Fabrikam, \"Ltd\"", "ACTIVE", "finn@fabrikam.test", 2, "Starter", "TRIALING"],
      ["Northwind Studio", "ACTIVE", "olga@northwind.test", 3, "Growth", "ACTIVE"],
    ]);
    assert.deepEqual(await names("?search=OLGA%40north"), ["Northwind Studio"]);
    assert.deepEqual(await names("?search=finn&sort=name"), ["Closing Co", "Contoso", "Fabrikam, \"Ltd\""]);
    assert.deepEqual(await names(`?search=${contoso.id}`), ["Contoso"]);
    assert.deepEqual(await names("?search=%25"), [], "a wildcard is text");
    assert.deepEqual(await names("?plan=starter&subscription=TRIALING"), ["Fabrikam, \"Ltd\""]);
    assert.deepEqual(await names("?plan=starter,growth&sort=-members"), ["Northwind Studio", "Fabrikam, \"Ltd\"", "Contoso"]);
    assert.deepEqual(await names("?status=ERASING"), ["Closing Co"]);
    // Both days count whole, in UTC.
    assert.deepEqual(await names("?from=2026-01-15&to=2026-01-15"), ["Contoso"]);
    assert.deepEqual(await names("?to=2026-01-14"), []);
    // What a business does not have comes last, whichever way.
    for (const sort of ["plan", "-plan"]) assert.equal((await names(`?sort=${sort}`)).at(-1), "Closing Co", sort);
    const pages = [await list("?sort=name&limit=3&page=1"), await list("?sort=name&limit=3&page=2"), await list("?sort=name&limit=3&page=3")];
    assert.deepEqual(pages.map((page) => page.data.length), [3, 1, 0]);
    for (const query of ["?sort=price", "?status=CLOSED", "?subscription=FREE", "?plan=A%20B", "?from=2026-02-30", "?from=2026-02-02&to=2026-02-01", "?limit=0", "?limit=101", "?page=0", "?x=1", `?search=${"x".repeat(101)}`, "?status=ACTIVE&status=ERASING"]) {
      refused(await viewer.call("GET", "businesses", { path: `businesses${query}` }), 400, "INVALID_INPUT");
    }
  });

  await t.test("the summary counts status and subscription apart and names the plans in use", async () => {
    const { data } = (await viewer.call("GET", "businesses-summary")).body;
    assert.deepEqual(data, { all: 4, active: 3, suspended: 0, erasing: 1, trialing: 1, trialsEndingSoon: 1, pastDue: 0, plans: [{ code: "growth", name: "Growth" }, { code: "starter", name: "Starter" }] });
  });

  await t.test("the CSV holds the filtered rows, quotes them, neutralises formulas and is logged", async () => {
    await admin.query("update workspaces set name = '=SUM(A1)' where id = $1", [contoso.id]);
    const res = await viewer.call("GET", "businesses/export", { path: "businesses/export?plan=starter&sort=name" });
    await admin.query("update workspaces set name = 'Contoso' where id = $1", [contoso.id]);
    const lines = res.text.replace("\uFEFF", "").trim().split("\r\n");
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^Business,Business ID,Owner,/);
    assert.ok(lines.some((line) => line.startsWith("'=SUM(A1),")) || lines.some((line) => line.startsWith("\"'=SUM(A1)\"")), res.text);
    assert.ok(lines.some((line) => line.startsWith("\"Fabrikam, \"\"Ltd\"\"\",")), res.text);
    const [entry] = await entries("action = 'business.export'");
    assert.equal(entry.operator_id, viewer.id);
    assert.equal(entry.details.rows, 2);
  });

  await t.test("AC-OPS-025 the tabs show members, usage, connections and workspaces, never a record or a secret", async () => {
    await admin.query("insert into usage_meters (workspace_id, key, period, used) values ($1, 'campaign_emails_month', to_char(now() at time zone 'UTC', 'YYYY-MM'), 40), ($1, 'campaign_emails_month', '2020-01', 999)", [north.id]);
    const { data } = (await get(north.id)).body;
    assert.deepEqual([data.name, data.suspension, data.erasureDueAt, data.billing.planCode, data.billing.interval, data.billing.priceMinor, data.billing.seats], ["Northwind Studio", null, null, "growth", "YEAR", 49000, 5]);
    assert.ok((await get(closing.id)).body.data.erasureDueAt);
    assert.equal((await get(closing.id)).body.data.billing, null);

    const members = (await get(north.id, "/members")).body;
    assert.deepEqual(members.data.map((row) => [row.name, row.role, row.status]), [["Olga Owner", "OWNER", "ACTIVE"], ["Ada Admin", "ADMIN", "ACTIVE"], ["Gil Gone", "REP", "DEACTIVATED"], ["Rae Rep", "REP", "ACTIVE"]]);
    assert.deepEqual((await get(north.id, "/members", viewer, "?role=REP&status=ACTIVE&search=rae")).body.total, 1);
    assert.equal((await get(fabrikam.id, "/members", viewer, "?search=olga")).body.total, 0, "another business's members stay out");
    refused(await get(north.id, "/members", viewer, "?role=BOSS"), 400, "INVALID_INPUT");

    const usage = (await get(north.id, "/usage")).body.data;
    const of = (key) => usage.items.find((item) => item.key === key);
    assert.deepEqual([usage.countedDay, usage.planName], [null, "Growth"]);
    assert.deepEqual([of("seats").used, of("seats").limit], [3, 5], "seats paid for, not the plan's maximum");
    assert.deepEqual([of("campaign_emails_month").used, of("campaign_emails_month").limit], [40, 1000], "this month only");
    assert.equal(of("storage_bytes").used, null, "not counted yet is not zero");
    const [space] = (await get(north.id, "/workspaces")).body.data;
    assert.deepEqual([space.id, space.countedDay, space.contacts, space.members], [north.id, null, null, 3]);
    // The others its Owner owns follow by name. Where they only work, or are an Owner no more, stays out.
    const owned = async (id) => (await get(id, "/workspaces")).body.data.map((row) => [row.name, row.status]);
    assert.deepEqual(await owned(north.id), [["Northwind Studio", "ACTIVE"]]);
    assert.deepEqual(await owned(contoso.id), [["Contoso", "ACTIVE"], ["Closing Co", "ERASING"], ["Fabrikam, \"Ltd\"", "ACTIVE"]]);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [fabrikam.memberships[0]]);
    assert.deepEqual((await owned(contoso.id)).map(([name]) => name), ["Contoso", "Closing Co"]);
    assert.deepEqual((await owned(fabrikam.id)).map(([name]) => name), ["Fabrikam, \"Ltd\""]);
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [fabrikam.memberships[0]]);
    assert.deepEqual((await get(north.id, "/connections")).body, { data: [], total: 0, more: false });
    assert.equal((await get(north.id, "/activity")).body.total, 0);
  });

  await t.test("AC-OPS-026 an unknown business is 404 everywhere, and a wrong ID 400 or 404", async () => {
    for (const part of ["", "/workspaces", "/members", "/usage", "/connections", "/activity"]) {
      refused(await get(randomUUID(), part), 404, "NOT_FOUND");
      assert.ok([400, 404].includes((await get("not-an-id", part)).status), part);
    }
    refused(await suspend({ id: randomUUID() }, "Nobody", { version: 1 }), 404, "NOT_FOUND");
    refused(await reactivate({ id: randomUUID() }, { version: 1 }), 404, "NOT_FOUND");
  });

  await t.test("BR-OPS-012 each business is counted once a day, and old counts go", async () => {
    const [ownerId] = north.memberships;
    await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id) select $1, 'C' || n, 'c' || n || '@x.test', $2 from generate_series(1, 3) n", [north.id, ownerId]);
    await admin.query("insert into contacts (workspace_id, last_name, email, owner_membership_id, archived_at) values ($1, 'Old', 'old@x.test', $2, now())", [north.id, ownerId]);
    await admin.query("insert into leads (workspace_id, first_name, last_name, email, owner_membership_id) values ($1, 'Lee', 'Lead', 'lee@x.test', $2)", [north.id, ownerId]);
    const job = app.get(BusinessStatistics);
    await Promise.all([job.round(), job.round()]);
    assert.equal(await count("select count(*) from workspace_statistics"), 3, "one for each, none for the one being erased");
    const [space] = (await get(north.id, "/workspaces")).body.data;
    assert.equal(space.countedDay, new Date().toISOString().slice(0, 10));
    assert.deepEqual([space.leads, space.deals, space.companies], [1, 0, 0]);
    assert.ok([3, 4].includes(space.contacts));
    assert.equal((await get(fabrikam.id, "/workspaces")).body.data[0].contacts, 0, "nothing of another business is counted");
    await admin.query("delete from contacts where workspace_id = $1", [north.id]);
    await job.round();
    assert.equal((await get(north.id, "/workspaces")).body.data[0].contacts, space.contacts, "today's count stays");
    await admin.query("insert into workspace_statistics (workspace_id, day, members, contacts, companies, leads, deals, storage_bytes, automation_rules, api_keys) select $1, (now() at time zone 'UTC')::date - n, 9, 9, 9, 9, 9, 9, 9, 9 from unnest(array[1, 400, 401]) n", [north.id]);
    await app.get(Purges).run();
    assert.equal(await count("select count(*) from workspace_statistics where workspace_id = $1", [north.id]), 3, "only the day before the last 400 goes");
    assert.equal((await get(north.id, "/workspaces")).body.data[0].contacts, space.contacts, "the newest day is shown");
  });

  await t.test("AC-OPS-027 a suspension needs the right, a category, a note, the exact name and the version that was seen", async () => {
    const name = "Northwind Studio";
    for (const who of [viewer, support]) {
      refused(await suspend(north, name, { who }), 403, "OPERATOR_FORBIDDEN");
      refused(await reactivate(north, { who }), 403, "OPERATOR_FORBIDDEN");
    }
    for (const body of [{ category: "SPITE" }, { category: null }, { reason: "" }, { reason: "   " }, { reason: "x".repeat(501) }, { confirmName: "" }, { version: 0 }, { version: "1" }, { extra: true }]) {
      await liftLimits();
      refused(await suspend(north, name, body), 400, "INVALID_INPUT");
    }
    for (const confirmName of ["northwind studio", "Northwind Studio ", "Fabrikam"]) refused(await suspend(north, confirmName), 400, "CONFIRMATION_MISMATCH");
    refused(await suspend(north, name, { version: 99 }), 409, "VERSION_CONFLICT");
    refused(await reactivate(north), 409, "NOT_SUSPENDED");
    await liftLimits();
    refused(await reactivate(north, { reason: "" }), 400, "INVALID_INPUT");
    assert.equal((await get(north.id)).body.data.status, "ACTIVE");
    assert.equal((await entries("action = 'business.suspend' and result = 'SUCCESS'")).length, 0);
    const [denied] = await entries("operator_id = $1 and result = 'DENIED'", [viewer.id]);
    assert.ok(denied, "a refusal is logged");
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1 and action like 'workspace.%suspend%'", [north.id]), 0);
  });

  const crmGet = (path, as, id = north.id) => crm("GET", `${W}${path}`, { path: at(`${W}${path}`, id), as });
  const sessions = () => count("select count(*) from auth_sessions where user_id = any($1)", [[olga.id, ada.id, rae.id]]);

  await t.test("AC-OPS-029 of two at once one suspends; the reason stays in the console", async () => {
    await liftLimits();
    const before = await sessions();
    const version = await versionOf(north.id);
    const answers = await Promise.all([suspend(north, "Northwind Studio", { version }), suspend(north, "Northwind Studio", { version, who: omar })]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    refused(answers.find(({ status }) => status === 409), 409, "VERSION_CONFLICT");
    refused(await suspend(north, "Northwind Studio"), 409, "ALREADY_SUSPENDED");
    const { data } = (await get(north.id)).body;
    assert.deepEqual([data.status, data.suspension.category, data.suspension.note, data.version], ["SUSPENDED", "TERMS_VIOLATION", NOTE, version + 1]);
    assert.ok(["Mina Hart", "Omar Diaz"].includes(data.suspension.by));
    assert.equal(data.subscription, "ACTIVE", "BR-OPS-016 the subscription is another matter");
    assert.deepEqual(await names("?status=SUSPENDED"), ["Northwind Studio"]);
    assert.equal(await sessions(), before, "BR-OPS-014 nobody is signed out");
    const [entry, ...more] = await entries("action = 'business.suspend' and result = 'SUCCESS'");
    assert.equal(more.length, 0);
    assert.deepEqual([entry.business_id, entry.reason, entry.after.category], [north.id, NOTE, "TERMS_VIOLATION"]);
    const { rows: own } = await admin.query("select * from audit_logs where workspace_id = $1 and action = 'workspace.suspended'", [north.id]);
    assert.equal(own.length, 1);
    assert.ok(!JSON.stringify(own).includes("bought list") && !JSON.stringify(own).includes("TERMS"), "the members' log does not say why");
    const activity = (await get(north.id, "/activity")).body;
    assert.ok(activity.data.some((row) => row.action === "business.suspend" && row.result === "SUCCESS" && row.reason === NOTE));
  });

  await t.test("AC-OPS-028 every route of the workspace is closed, but for the few an Owner needs", async () => {
    const open = { owner: [], admin: [] };
    const operations = Object.entries(bundle.paths).filter(([path]) => path.startsWith(W)).flatMap(([path, item]) => Object.entries(item).filter(([method]) => /^(get|post|put|patch|delete)$/.test(method)).map(([method, { operationId }]) => [method.toUpperCase(), path, operationId]));
    assert.ok(operations.length > 150);
    for (const [method, template, operationId] of operations) {
      for (const [who, as] of [["owner", olga], ["admin", ada]]) {
        const res = await crm(method, template, { path: at(template, north.id), as, contract: false, headers: { "Idempotency-Key": randomUUID() }, ...(method === "GET" ? {} : { body: {} }) });
        if (res.status === 403 && res.body?.error?.code === "WORKSPACE_SUSPENDED") continue;
        assert.ok(res.status < 500, `${operationId} ${res.status}`);
        open[who].push(operationId);
      }
    }
    // Cancelling an erasure answers for itself: there is none here, so it refuses in its own words.
    assert.deepEqual(open.admin.sort(), ["cancelErasure", "getWorkspaceSuspension"]);
    assert.deepEqual(open.owner.sort(), [
      "approveSupportAccess", "cancelErasure", "createCheckout", "createExport", "createPortalSession", "createSupportRequest", "denySupportAccess", "downloadExport", "endSupportAccess", "getBilling", "getFieldDescriptors", "getMyMembership", "getSupportRequest", "getWorkspace", "getWorkspaceSuspension", "listBillingInvoices", "listExports",
      "listSupportAccess", "listSupportRequests", "replyToSupportRequest", "requestErasure", "solveSupportRequest",
    ]);
  });

  await t.test("AC-OPS-029 AC-OPS-031 a member learns since when and who can help; the Owner reaches billing, exports and erasure", async () => {
    for (const as of [olga, ada, rae]) {
      const { data } = (await crmGet("/suspension", as)).body;
      assert.deepEqual([data.name, data.owners, data.supportEmail], ["Northwind Studio", ["Olga Owner"], "support@folio.test"]);
      assert.deepEqual(Object.keys(data).sort(), ["name", "owners", "role", "supportEmail", "suspendedAt"], "neither the category nor the note");
      refused(await crmGet("/contacts", as), 403, "WORKSPACE_SUSPENDED");
    }
    for (const as of [stranger, gone]) {
      refused(await crmGet("/suspension", as), 404, "NOT_FOUND");
      refused(await crmGet("/contacts", as), 404, "NOT_FOUND");
    }
    refused(await crmGet("/suspension", finn, fabrikam.id), 404, "NOT_FOUND");
    const mine = (await crm("GET", "/api/v1/workspaces", { as: rae })).body.data;
    assert.deepEqual(mine.map((row) => [row.name, row.suspended]).sort(), [["Fabrikam, \"Ltd\"", false], ["Northwind Studio", true]]);
    assert.equal((await crmGet("/contacts", rae, fabrikam.id)).status, 200, "the other workspace is as before");

    for (const [entity, list] of [["CONTACT", "contacts"], ["COMPANY", "companies"], ["LEAD", "leads"], ["DEAL", "deals"]]) {
      const fields = await crm("GET", `${W}/metadata/{entity}/fields`, { path: at(`${W}/metadata/${list}/fields`, north.id), as: olga });
      assert.equal(fields.status, 200, list);
      const columns = fields.body.data.map((field) => field.key).slice(0, 50);
      const file = await crm("POST", `${W}/exports`, { path: at(`${W}/exports`, north.id), as: olga, body: { entity, columns, archived: "all" }, contract: false });
      assert.equal(file.status, 200, `${list}: ${JSON.stringify(file.body)}`);
    }
    refused(await crm("POST", `${W}/exports`, { path: at(`${W}/exports`, north.id), as: ada, body: { entity: "LEAD", columns: ["lastName"] }, contract: false }), 403, "WORKSPACE_SUSPENDED");
  });

  await t.test("AC-OPS-030 reactivating opens it again, and the console keeps both entries", async () => {
    await liftLimits();
    const version = await versionOf(north.id);
    refused(await reactivate(north, { version: version - 1 }), 409, "VERSION_CONFLICT");
    const answers = await Promise.all([reactivate(north, { version }), reactivate(north, { version, who: omar })]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    const { data } = (await get(north.id)).body;
    assert.deepEqual([data.status, data.suspension], ["ACTIVE", null]);
    for (const as of [olga, ada, rae]) assert.equal((await crmGet("/contacts", as)).status, 200, "the same session works");
    refused(await crmGet("/suspension", rae), 404, "NOT_FOUND");
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1 and action = 'workspace.reactivated'", [north.id]), 1);
    assert.deepEqual((await get(north.id, "/activity", viewer, "?action=business.reactivate")).body.data.filter((row) => row.result === "SUCCESS").map((row) => row.reason), ["The list policy arrived."]);
  });

  await t.test("a business that waits for its erasure can be suspended, and stays closed to everyone", async () => {
    assert.equal((await suspend(closing, "Closing Co", { category: "OWNER_REQUEST" })).status, 200);
    const { data } = (await get(closing.id)).body;
    assert.equal(data.status, "ERASING");
    assert.equal(data.suspension.category, "OWNER_REQUEST");
    refused(await crmGet("/suspension", finn, closing.id), 404, "NOT_FOUND");
    assert.equal((await reactivate(closing)).status, 200);
  });

  await t.test("AC-OPS-026 10,000 businesses are listed, searched, sorted and counted quickly", async () => {
    await admin.query("insert into workspaces (name, currency, timezone, created_by_user_id) select 'Bulk ' || n, 'EUR', 'UTC', $1 from generate_series(1, 10000) n", [finn.id]);
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) select id, $1, 'OWNER', 'ACTIVE' from workspaces where name like 'Bulk %'", [finn.id]);
    await admin.query("insert into workspace_statistics (workspace_id, day, members, contacts, companies, leads, deals, storage_bytes, automation_rules, api_keys, last_activity_at) select id, current_date - n, 1, 1, 1, 1, 1, 1, 1, 1, now() from workspaces, generate_series(0, 9) n where name like 'Bulk %'");
    await admin.query("analyze workspaces, workspace_memberships, workspace_statistics");
    const times = {};
    for (const query of ["businesses", "businesses?sort=-activity", "businesses?sort=owner&page=100&limit=100", "businesses?search=bulk%20777", "businesses-summary"]) {
      const start = performance.now();
      assert.equal((await viewer.call("GET", query.split("?")[0], { path: query })).status, 200);
      times[query] = Math.round(performance.now() - start);
    }
    assert.ok(Object.values(times).every((ms) => ms < 2000), JSON.stringify(times));
  });
});
