import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { EventConsumer } from "../dist/platform/public.js";
import { QuoteExpiry } from "../dist/sales-operations/quote-expiry.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  ofDeal: `${W}/deals/{dealId}/quotes`,
  quote: `${W}/quotes/{quoteId}`,
  lines: `${W}/quotes/{quoteId}/lines`,
  send: `${W}/quotes/{quoteId}/send`,
  revise: `${W}/quotes/{quoteId}/revise`,
  accept: `${W}/quotes/{quoteId}/accept`,
  decline: `${W}/quotes/{quoteId}/decline`,
  settings: `${W}/settings/quotes`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  move: `${W}/deals/{dealId}/move`,
  pipelines: `${W}/pipelines`,
  contacts: `${W}/contacts`,
  products: `${W}/products`,
  product: `${W}/products/{productId}`,
  notifications: `${W}/me/notifications`,
};
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const zoneDay = (timeZone) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());

// TC-SOP-003 Integration against PostgreSQL and Redis; every response is validated against the bundled contract. Covers
// AC-SOP-002 (quote lines), AC-SOP-004 to 007 and the server part of AC-SOP-003.
test("TC-SOP-003 quotes against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_quotes_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const consumer = app.get(EventConsumer);

  const [owner, manager, rep, otherRep, outsider] = [await user("Olga Owner"), await user("Max Manager"), await user("Rae Rep"), await user("Otto Rep"), await user("Ned Else")];
  const ws = await workspace("Quote Co", [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const other = await workspace("Other Co", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, , repId, otherRepId] = ws.memberships;

  const at = (tpl, ids = {}, workspaceId = ws.id) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId, ...ids })[key]);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code, label) => {
    assert.equal(res.status, status, `${label ?? ""} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, label);
    return res.body.error;
  };
  const post = async (tpl, body, as = owner, workspaceId = ws.id) => ok(await call("POST", tpl, { path: at(tpl, {}, workspaceId), as, body }), 201);
  const pipeline = await post(T.pipelines, { name: "Sales", stages });
  const stage = (name) => pipeline.stages.find((one) => one.name === name).id;
  const contact = (firstName) => post(T.contacts, { firstName, lastName: "Contact", email: `${randomUUID().slice(0, 8)}@example.com` }, rep);
  const deal = (extra = {}) => post(T.deals, { title: "Cold chain", amount: "100", pipelineId: pipeline.id, stageId: stage("New"), ...extra }, rep);
  const product = (extra = {}) => post(T.products, { sku: `P-${randomUUID().slice(0, 8)}`, name: "Liner", description: "Insulated.", unit: "box", unitPrice: "6.40", ...extra });

  const create = (as, dealId, body = {}, { key = randomUUID() } = {}) =>
    call("POST", T.ofDeal, { path: at(T.ofDeal, { dealId }), as, body, headers: key === null ? {} : { "Idempotency-Key": key } });
  const list = (as, dealId, query = "") => call("GET", T.ofDeal, { path: `${at(T.ofDeal, { dealId })}${query}`, as });
  const get = (as, quoteId, workspaceId) => call("GET", T.quote, { path: at(T.quote, { quoteId }, workspaceId), as });
  const update = (as, quoteId, body) => call("PATCH", T.quote, { path: at(T.quote, { quoteId }), as, body });
  const setLines = (as, quoteId, body) => call("PUT", T.lines, { path: at(T.lines, { quoteId }), as, body });
  const command = (name) => (as, quoteId, body) =>
    call("POST", T[name], { path: at(T[name], { quoteId }), as, body: typeof body === "number" ? { expectedVersion: body } : body });
  const [send, revise, accept, decline] = ["send", "revise", "accept", "decline"].map(command);
  const typed = (extra = {}) => ({ name: "Installation", quantity: "1", unitPrice: "250", ...extra });
  const fresh = async (body = { lines: [typed()] }, dealId) => ok(await create(rep, dealId ?? (await deal()).id, body), 201);
  const sent = async (body, dealId) => {
    const quote = await fresh(body, dealId);
    return ok(await send(rep, quote.id, quote.rowVersion));
  };
  const audit = async (id) => (await admin.query("select action, changes, actor_type, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;
  const events = async (id) =>
    (await admin.query("select id, workspace_id, payload from outbox_events where type = 'sales-operations.quote-status-changed' and payload->>'quoteId' = $1 order by occurred_at, (payload->>'from' = 'SENT')", [id])).rows;
  const setZone = (zone) => admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
  const readDeal = async (dealId) => ok(await call("GET", T.deal, { path: at(T.deal, { dealId }), as: owner }));

  await t.test("AC-SOP-006 a quote gets the next number of the year, and one key gives one quote", async () => {
    const { id: dealId } = await deal();
    const year = day().slice(0, 4);
    const key = randomUUID();
    const quote = ok(await create(rep, dealId, {}, { key }), 201);
    assert.equal(quote.number, `Q-${year}-0001`);
    assert.deepEqual(
      [quote.version, quote.status, quote.subtotal, quote.lines, quote.note, quote.contact, quote.sentAt, quote.decidedAt, quote.rowVersion],
      [1, "DRAFT", "0.00", [], null, null, null, null, 1],
    );
    assert.equal(quote.validUntil, day(30));
    assert.deepEqual(quote.createdBy, { membershipId: repId, name: "Rae Rep" });
    assert.deepEqual(quote.deal, { id: dealId, title: "Cold chain", archived: false });
    assert.equal(ok(await create(rep, dealId, {}, { key }), 201).id, quote.id, "a repeat returns the same quote");
    refused(await create(rep, dealId, { note: "Other" }, { key }), 409, "IDEMPOTENCY_CONFLICT");
    refused(await create(rep, dealId, {}, { key: null }), 400, "IDEMPOTENCY_KEY_REQUIRED");
    refused(await create(rep, dealId, {}, { key: "not a key!" }), 400, "INVALID_INPUT");

    const many = await Promise.all(Array.from({ length: 12 }, () => create(rep, dealId)));
    const numbers = many.map((res) => ok(res, 201).number).sort();
    assert.deepEqual(numbers, Array.from({ length: 12 }, (_, i) => `Q-${year}-${String(i + 2).padStart(4, "0")}`), "parallel quotes neither share nor skip a number");
    assert.deepEqual((await audit(quote.id)).map((row) => [row.action, row.changes.number, row.changes.version]), [["quote.created", quote.number, 1]]);
  });

  await t.test("the prefix of new numbers is a setting of Owners and Admins", async () => {
    const year = day().slice(0, 4);
    const path = at(T.settings);
    const read = async () => ok(await call("GET", T.settings, { path, as: rep }));
    assert.deepEqual(await read(), { prefix: "Q-", nextNumber: `Q-${year}-0014` });
    const change = (as, prefix) => call("PATCH", T.settings, { path, as, body: { prefix } });
    refused(await change(rep, "X-"), 403, "FORBIDDEN");
    refused(await change(manager, "X-"), 403, "FORBIDDEN");
    for (const wrong of ["", " ", "a b", "x".repeat(11), "é", null, 5]) refused(await change(owner, wrong), 400, "INVALID_INPUT", String(wrong));
    assert.deepEqual(ok(await change(owner, " QT/")), { prefix: "QT/", nextNumber: `QT/${year}-0014` });
    assert.equal((await fresh()).number, `QT/${year}-0014`, "the count goes on");
    ok(await change(owner, "QT/"));
    ok(await change(owner, "Q-"));
    assert.equal(await count("select count(*) from audit_logs where action = 'workspace.quote-numbers-changed'"), 2, "saving the same prefix leaves no entry");

    // A new year starts at 1 with the prefix of the last one.
    await admin.query("update quote_number_sequences set year = year - 1, prefix = 'OLD-' where workspace_id = $1", [ws.id]);
    assert.equal((await read()).nextNumber, `OLD-${year}-0001`);
    ok(await change(owner, "N-"));
    assert.equal((await fresh()).number, `N-${year}-0001`);
  });

  await t.test("AC-SOP-003 the server works out every total", async () => {
    const quote = await fresh({
      lines: [typed({ name: "Consulting", quantity: "40", unitPrice: "85" }), typed({ quantity: "2000", unitPrice: "1.85", discountPercent: "5" }), typed({ quantity: "1.5", unitPrice: "0.33" })],
    });
    assert.deepEqual(quote.lines.map((line) => line.lineTotal), ["3400.00", "3515.00", "0.50"]);
    assert.deepEqual([quote.lines[1].quantity, quote.lines[1].unitPrice, quote.lines[1].discountPercent], ["2000.000", "1.85", "5.00"]);
    assert.equal(quote.subtotal, "6915.50");
    const replace = (...lines) => setLines(rep, quote.id, { expectedVersion: 1, lines });
    refused(await replace(typed({ lineTotal: "1.00" })), 400, "INVALID_INPUT", "a total from the client");
    refused(await replace(typed({ quantity: "999999999.999", unitPrice: "9999999999999.99" })), 400, "INVALID_INPUT", "too large");
    refused(await replace(typed({ unitPrice: "9999999999999.99" }), typed({ unitPrice: "0.01" })), 400, "INVALID_INPUT", "sum too large");
    assert.equal(ok(await get(rep, quote.id)).subtotal, "6915.50", "a refused change changes nothing");
  });

  await t.test("lines and details are checked at their bounds", async () => {
    const quote = await fresh();
    const replace = (lines) => setLines(rep, quote.id, { expectedVersion: 1, lines });
    const [{ id }] = quote.lines;
    for (const [label, line] of [
      ["empty", {}], ["no name", typed({ name: undefined })], ["blank name", typed({ name: "  " })], ["name of 201", typed({ name: "x".repeat(201) })],
      ["no quantity", typed({ quantity: undefined })], ["zero", typed({ quantity: "0" })], ["0.000", typed({ quantity: "0.000" })], ["negative", typed({ quantity: "-1" })],
      ["4 decimals", typed({ quantity: "1.0001" })], ["10^9", typed({ quantity: "1000000000" })], ["a number", typed({ quantity: 1 })],
      ["no price", typed({ unitPrice: undefined })], ["negative price", typed({ unitPrice: "-1" })],
      ["discount above 100", typed({ discountPercent: "100.01" })], ["negative discount", typed({ discountPercent: "-1" })],
      ["unit of 21", typed({ unit: "x".repeat(21) })], ["unknown field", typed({ price: "1" })],
      ["id and product", { id, productId: randomUUID() }], ["unknown line", { id: randomUUID() }],
    ]) refused(await replace([line]), 400, "INVALID_INPUT", label);
    refused(await replace(Array.from({ length: 201 }, () => typed())), 400, "INVALID_INPUT", "201 lines");
    refused(await replace([{ id }, { id }]), 400, "INVALID_INPUT", "a line twice");
    refused(await replace(undefined), 400, "INVALID_INPUT", "no list");
    const full = ok(await replace(Array.from({ length: 200 }, (_, i) => typed({ name: `Line ${i + 1}`, unitPrice: "0.10" }))));
    assert.equal(full.lines.length, 200);
    assert.equal(full.subtotal, "20.00");

    const dealId = quote.deal.id;
    for (const [label, body] of [
      ["yesterday", { validUntil: day(-1) }], ["no such day", { validUntil: "2027-02-30" }], ["after 2100", { validUntil: "2101-01-01" }], ["an instant", { validUntil: `${day(1)}T00:00:00Z` }],
      ["note of 501", { note: "x".repeat(501) }], ["control character", { note: "a\u0007" }], ["a line to keep", { lines: [{ id: randomUUID(), quantity: "1" }] }], ["unknown field", { status: "SENT" }],
    ]) refused(await create(rep, dealId, body), 400, "INVALID_INPUT", label);
    const today = ok(await create(rep, dealId, { validUntil: day(), note: ` ${"é".repeat(500)} ` }), 201);
    assert.equal(today.validUntil, day(), "today still holds");
    assert.equal(today.note.length, 500);
  });

  await t.test("AC-SOP-002, AC-SOP-004 a catalog line is a copy, and only offered products can be added", async () => {
    const liner = await product({ sku: "CCL-40" });
    const quote = await fresh({
      lines: [
        { productId: liner.id, quantity: "10" },
        { productId: liner.id, quantity: "1", unitPrice: "5", name: "Liner, sample", discountPercent: "50", description: null, unit: null },
      ],
    });
    const [copy, changed] = quote.lines;
    assert.deepEqual([copy.productId, copy.sku, copy.name, copy.description, copy.unit, copy.unitPrice, copy.lineTotal], [liner.id, "CCL-40", "Liner", "Insulated.", "box", "6.40", "64.00"]);
    assert.deepEqual([changed.sku, changed.name, changed.description, changed.unit, changed.lineTotal], ["CCL-40", "Liner, sample", null, null, "2.50"]);

    ok(await call("PATCH", T.product, { path: at(T.product, { productId: liner.id }), as: owner, body: { expectedVersion: 1, name: "Renamed", unitPrice: "9.99", active: false } }));
    assert.deepEqual(ok(await get(rep, quote.id)).lines, quote.lines, "a changed product leaves the quote alone");
    const replace = (lines) => setLines(rep, quote.id, { expectedVersion: 1, lines });
    refused(await replace([{ productId: liner.id, quantity: "1" }]), 400, "PRODUCT_UNAVAILABLE", "not offered");
    const gone = await product();
    assert.equal((await call("DELETE", T.product, { path: `${at(T.product, { productId: gone.id })}?expectedVersion=1`, as: owner })).status, 204);
    refused(await replace([{ productId: gone.id, quantity: "1" }]), 400, "PRODUCT_UNAVAILABLE", "archived");
    const theirs = await post(T.products, { sku: "THEIRS", name: "Theirs", unit: "box", unitPrice: "1" }, outsider, other.id);
    refused(await replace([{ productId: theirs.id, quantity: "1" }]), 400, "PRODUCT_UNAVAILABLE", "another workspace's");
    refused(await replace([{ productId: randomUUID(), quantity: "1" }]), 400, "PRODUCT_UNAVAILABLE", "missing");

    const kept = ok(await replace([typed(), { id: copy.id, quantity: "20" }]));
    assert.deepEqual(kept.lines.map((line) => line.name), ["Installation", "Liner"], "the order is the one sent");
    assert.deepEqual([kept.lines[1].id, kept.lines[1].unitPrice, kept.lines[1].lineTotal], [copy.id, "6.40", "128.00"], "a line already there stays although its product is no longer offered");
    assert.equal(kept.rowVersion, 2);
    refused(await replace([typed()]), 409, "VERSION_CONFLICT");
    const entry = (await audit(quote.id)).at(-1);
    assert.equal(entry.action, "quote.line-changed");
    assert.deepEqual(entry.changes.lineCount, { old: 2, new: 2 });
    assert.deepEqual(entry.changes.subtotal, { old: "66.50", new: "378.00" });
  });

  await t.test("a draft's contact, last day and note", async () => {
    const [cara, stranger] = [await contact("Cara"), await contact("Stan")];
    const { id: dealId } = await deal({ contacts: [{ contactId: cara.id, isPrimary: true }] });
    assert.ok(refused(await create(rep, dealId, { contactId: stranger.id }), 400, "INVALID_INPUT").details.contactId);
    const quote = await fresh({ contactId: cara.id }, dealId);
    assert.deepEqual(quote.contact, { id: cara.id, name: "Cara Contact", restricted: false });
    refused(await update(rep, quote.id, { expectedVersion: 1 }), 400, "INVALID_INPUT", "nothing");
    refused(await update(rep, quote.id, { expectedVersion: 1, contactId: stranger.id }), 400, "INVALID_INPUT");
    refused(await update(rep, quote.id, { expectedVersion: 1, validUntil: day(-1) }), 400, "INVALID_INPUT");
    const same = ok(await update(rep, quote.id, { expectedVersion: 1, contactId: cara.id, validUntil: quote.validUntil, note: "" }));
    assert.equal(same.rowVersion, 1, "equal values change nothing");
    const changed = ok(await update(rep, quote.id, { expectedVersion: 1, contactId: null, validUntil: day(5), note: "Prices without tax." }));
    assert.deepEqual([changed.contact, changed.validUntil, changed.note, changed.rowVersion], [null, day(5), "Prices without tax.", 2]);
    refused(await update(rep, quote.id, { expectedVersion: 1, note: "x" }), 409, "VERSION_CONFLICT");
    const entry = (await audit(quote.id)).at(-1);
    assert.equal(entry.action, "quote.updated");
    assert.deepEqual(entry.changes.note, { changed: true }, "the text is not copied to the log");
  });

  await t.test("AC-SOP-005 a sent quote never changes; the change goes into a new version", async () => {
    const empty = await fresh({});
    refused(await send(rep, empty.id, 1), 409, "QUOTE_EMPTY");
    const draft = await fresh({ lines: [typed(), typed({ name: "Second" })], note: "Hello" });
    for (const early of [revise, accept, decline]) refused(await early(rep, draft.id, 1), 409, "QUOTE_NOT_SENT");
    refused(await send(rep, draft.id, 2), 409, "VERSION_CONFLICT");
    const v1 = ok(await send(rep, draft.id, 1));
    assert.equal(v1.status, "SENT");
    assert.ok(v1.sentAt);
    refused(await setLines(rep, v1.id, { expectedVersion: 2, lines: [] }), 409, "QUOTE_NOT_DRAFT");
    refused(await setLines(rep, v1.id, { expectedVersion: 1, lines: [] }), 409, "QUOTE_NOT_DRAFT", "the state is told before a stale version");
    refused(await update(rep, v1.id, { expectedVersion: 2, note: "x" }), 409, "QUOTE_NOT_DRAFT");
    refused(await send(rep, v1.id, 2), 409, "QUOTE_NOT_DRAFT");

    // Two members press Revise at once.
    const both = await Promise.all([revise(rep, v1.id, 2), revise(owner, v1.id, 2)]);
    assert.deepEqual(both.map((res) => res.status).sort(), [201, 409]);
    assert.equal(both.find((res) => res.status === 409).body.error.code, "REVISION_EXISTS");
    const v2 = both.find((res) => res.status === 201).body.data;
    assert.deepEqual([v2.number, v2.version, v2.status, v2.subtotal, v2.note, v2.validUntil], [v1.number, 2, "DRAFT", "500.00", "Hello", v1.validUntil]);
    assert.deepEqual(v2.lines.map((line) => line.name), ["Installation", "Second"]);
    assert.ok(v2.lines.every((line) => !v1.lines.some((old) => old.id === line.id)));
    assert.equal(ok(await get(rep, v1.id)).status, "SENT", "the sent version stays with the customer");
    assert.deepEqual(ok(await list(rep, v1.deal.id)).map((row) => [row.version, row.status]), [[2, "DRAFT"], [1, "SENT"]]);

    const changed = ok(await setLines(rep, v2.id, { expectedVersion: 1, lines: [{ id: v2.lines[0].id, unitPrice: "200" }] }));
    const again = ok(await send(rep, v2.id, changed.rowVersion));
    assert.equal(again.subtotal, "200.00");
    const old = ok(await get(rep, v1.id));
    assert.deepEqual([old.status, old.subtotal, old.lines.length, old.decidedAt], ["SUPERSEDED", "500.00", 2, null]);
    assert.deepEqual(old.versions.map((one) => [one.version, one.status]), [[1, "SUPERSEDED"], [2, "SENT"]]);
    assert.deepEqual(ok(await list(rep, v1.deal.id)).map((row) => row.version), [2], "a replaced version leaves the deal's list");
    for (const late of [accept, decline, revise]) refused(await late(rep, v1.id, old.rowVersion), 409, "QUOTE_NOT_SENT");
    assert.deepEqual((await audit(v1.id)).map((row) => row.action), ["quote.created", "quote.sent"]);
    assert.deepEqual((await audit(v2.id)).map((row) => row.action), ["quote.revised", "quote.line-changed", "quote.sent"]);
    assert.deepEqual((await events(v1.id)).map((row) => [row.payload.from, row.payload.to]), [["DRAFT", "SENT"], ["SENT", "SUPERSEDED"]]);
  });

  await t.test("AC-SOP-005 the database refuses changes to a sent quote too", async () => {
    const quote = await sent();
    const violates = (constraint) => (error) => error.code === "23514" && error.constraint === constraint;
    for (const [query, constraint] of [
      ["update quotes set subtotal = 1 where id = $1", "quotes_immutable"],
      ["update quotes set note = 'x' where id = $1", "quotes_immutable"],
      ["update quotes set valid_until = '2099-01-01' where id = $1", "quotes_immutable"],
      ["update quotes set status = 'DRAFT', sent_at = null where id = $1", "quotes_immutable"],
      ["update quotes set number = 'X' where id = $1", "quotes_identity"],
      ["update quote_lines set quantity = 5 where quote_id = $1", "quote_lines_immutable"],
      ["delete from quote_lines where quote_id = $1", "quote_lines_immutable"],
    ]) await assert.rejects(admin.query(query, [quote.id]), violates(constraint), query);
    await assert.rejects(appRole.query("delete from quotes"), (error) => error.code === "42501");
    for (const table of ["quotes", "quote_lines", "quote_number_sequences"]) {
      assert.equal((await appRole.query(`select * from ${table}`)).rowCount, 0, `${table}: nothing without a workspace`);
    }
  });

  await t.test("AC-SOP-007 accepting sets the deal's amount on request and never its stage", async () => {
    const quote = await sent();
    const before = await readDeal(quote.deal.id);
    const kept = ok(await accept(rep, quote.id, { expectedVersion: 2, note: " By phone. " }));
    assert.deepEqual([kept.status, kept.decisionNote, kept.decidedBy.membershipId], ["ACCEPTED", "By phone.", repId]);
    assert.ok(kept.decidedAt);
    assert.deepEqual(await readDeal(quote.deal.id), before, "not asked, not changed");

    const second = await sent();
    const start = await readDeal(second.deal.id);
    const accepted = ok(await accept(owner, second.id, { expectedVersion: 2, updateDealAmount: true }));
    const after = await readDeal(second.deal.id);
    assert.equal(accepted.status, "ACCEPTED");
    assert.deepEqual([start.amount, after.amount], ["100.00", "250.00"]);
    assert.deepEqual({ ...after, amount: 0, version: 0, updatedAt: 0 }, { ...start, amount: 0, version: 0, updatedAt: 0 }, "nothing else of the deal changes");
    for (const again of [accept, decline]) refused(await again(rep, second.id, accepted.rowVersion), 409, "QUOTE_NOT_SENT");

    const third = await sent();
    const race = await Promise.all([accept(rep, third.id, { expectedVersion: 2, updateDealAmount: true }), decline(owner, third.id, 2), accept(owner, third.id, 2)]);
    assert.deepEqual(race.map((res) => res.status).sort(), [200, 409, 409]);
    assert.equal((await events(third.id)).filter((row) => row.payload.from === "SENT").length, 1);
    assert.equal((await readDeal(third.deal.id)).amount, race[0].status === 200 ? "250.00" : "100.00", "a refused answer leaves the amount alone");

    const stale = await sent();
    refused(await accept(rep, stale.id, { expectedVersion: 1, updateDealAmount: true }), 409, "VERSION_CONFLICT");
    assert.equal((await readDeal(stale.deal.id)).amount, "100.00");
    const no = ok(await decline(rep, stale.id, { expectedVersion: 2, note: "Too expensive" }));
    assert.deepEqual([no.status, no.decisionNote], ["DECLINED", "Too expensive"]);
  });

  await t.test("AC-SOP-007 on a closed deal the answer is recorded and the amount stays", async () => {
    const quote = await sent();
    const dealId = quote.deal.id;
    const { version } = await readDeal(dealId);
    ok(await call("POST", T.move, { path: at(T.move, { dealId }), as: rep, body: { expectedVersion: version, targetStageId: stage("Won") } }));
    refused(await accept(rep, quote.id, { expectedVersion: 2, updateDealAmount: true }), 409, "DEAL_CLOSED");
    assert.equal(ok(await get(rep, quote.id)).status, "SENT");
    assert.equal(ok(await accept(rep, quote.id, 2)).status, "ACCEPTED");
    assert.equal((await readDeal(dealId)).amount, "100.00");
  });

  await t.test("a version accepted meanwhile ends the revision; a declined one does not", async () => {
    const quote = await sent();
    const next = ok(await revise(rep, quote.id, 2), 201);
    ok(await accept(rep, quote.id, 2));
    refused(await send(rep, next.id, 1), 409, "QUOTE_ALREADY_ACCEPTED");
    const turnedDown = await sent();
    const better = ok(await revise(rep, turnedDown.id, 2), 201);
    ok(await decline(rep, turnedDown.id, 2));
    assert.equal(ok(await send(rep, better.id, 1)).status, "SENT");
    assert.equal(ok(await get(rep, turnedDown.id)).status, "DECLINED", "an answer stays an answer");
  });

  await t.test("AC-SOP-006 a quote expires after its last day in the workspace's time zone", async (s) => {
    s.after(() => setZone("UTC"));
    await setZone("Pacific/Pago_Pago");
    const lastDay = zoneDay("Pacific/Pago_Pago");
    const until = { lines: [typed()], validUntil: lastDay };
    const [due, late, draft, open] = [await sent(until), await sent(until), await fresh(until), await sent()];
    const expiry = app.get(QuoteExpiry);
    await expiry.round();
    assert.equal(ok(await get(rep, due.id)).status, "SENT", "its last day is not over there");

    await setZone("Pacific/Kiritimati");
    assert.notEqual(zoneDay("Pacific/Kiritimati"), lastDay);
    for (const tooLate of [accept, decline, revise]) refused(await tooLate(rep, due.id, 2), 409, "QUOTE_EXPIRED", "before the job has run");
    refused(await accept(rep, due.id, { expectedVersion: 2, updateDealAmount: true }), 409, "QUOTE_EXPIRED");
    assert.equal((await readDeal(due.deal.id)).amount, "100.00");
    assert.ok(refused(await send(rep, draft.id, 1), 400, "INVALID_INPUT").details.validUntil);

    // A workspace that waits for erasure is left alone.
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [ws.id, ownerId]);
    await expiry.round();
    assert.equal(await count("select count(*) from quotes where id = $1 and status = 'SENT'", [due.id]), 1);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [ws.id]);

    await Promise.all([expiry.round(), expiry.round()]);
    await expiry.round();
    for (const { id } of [due, late]) {
      const gone = ok(await get(rep, id));
      assert.deepEqual([gone.status, gone.decidedBy], ["EXPIRED", null]);
      assert.ok(gone.decidedAt);
      assert.deepEqual((await events(id)).map((row) => row.payload.to), ["SENT", "EXPIRED"], "told once");
      assert.deepEqual((await audit(id)).filter((row) => row.action === "quote.expired").map((row) => [row.actor_type, row.actor_membership_id]), [["SYSTEM", null]]);
      refused(await accept(rep, id, gone.rowVersion), 409, "QUOTE_NOT_SENT");
    }
    assert.equal(ok(await get(rep, draft.id)).status, "DRAFT", "a draft does not expire");
    assert.equal(ok(await get(rep, open.id)).status, "SENT");
  });

  await t.test("the deal's owner hears of an answer once, and not of their own", async () => {
    const drain = async (id) => {
      for (const row of await events(id)) {
        for (let twice = 0; twice < 2; twice += 1) await consumer.consume({ eventId: row.id, handler: "notifications.quote-status-changed", workspaceId: row.workspace_id });
      }
    };
    const told = async (as) => ok(await call("GET", T.notifications, { path: at(T.notifications), as })).filter((row) => row.kind === "QUOTE_STATUS_CHANGED");
    const [yes, no, own] = [await sent(), await sent(), await sent()];
    ok(await accept(owner, yes.id, 2));
    ok(await decline(owner, no.id, 2));
    ok(await accept(rep, own.id, 2));
    for (const { id } of [yes, no, own]) await drain(id);
    const mine = await told(rep);
    assert.deepEqual(mine.map((row) => row.subject.title), [`${no.number} was declined`, `${yes.number} was accepted`]);
    assert.equal(mine[1].subject.href, `/w/${ws.id}/quotes/${yes.id}`);
    assert.equal((await told(owner)).length, 0);
    await admin.query("update deals set owner_membership_id = $2 where id = $1", [yes.deal.id, ownerId]);
    assert.equal((await told(rep)).length, 1, "a deal out of sight takes its quotes along");
  });

  await t.test("AC-SOP-007 a quote is as visible and as editable as its deal", async () => {
    const quote = await sent();
    const dealId = quote.deal.id;
    for (const as of [owner, rep]) ok(await get(as, quote.id));
    refused(await get(otherRep, quote.id), 404, "NOT_FOUND", "another Rep");
    refused(await list(otherRep, dealId), 404, "NOT_FOUND");
    refused(await create(otherRep, dealId), 404, "NOT_FOUND");
    for (const act of [send, revise, accept, decline]) refused(await act(otherRep, quote.id, 2), 404, "NOT_FOUND");
    refused(await accept(otherRep, quote.id, { expectedVersion: 2, updateDealAmount: true }), 404, "NOT_FOUND");
    refused(await get(outsider, quote.id, other.id), 404, "NOT_FOUND", "another workspace");
    refused(await get(outsider, quote.id), 404, "NOT_FOUND", "not a member");
    refused(await get(rep, randomUUID()), 404, "NOT_FOUND", "missing");
    refused(await get(rep, "nope"), 400, "INVALID_INPUT", "not an ID");
    refused(await get(undefined, quote.id), 401, "UNAUTHORIZED");
    const forged = await call("POST", T.send, { path: at(T.send, { quoteId: quote.id }), as: rep, body: { expectedVersion: 2 }, headers: { Origin: "https://evil.example" } });
    assert.equal(forged.status, 403);

    // Shared with them to read: they see the quote and may change nothing.
    await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_membership_id, access, created_by_membership_id) values ($1, 'DEAL', $2, $3, 'READ', $4)", [ws.id, dealId, otherRepId, ownerId]);
    const before = await readDeal(dealId);
    ok(await get(otherRep, quote.id));
    refused(await create(otherRep, dealId), 403, "FORBIDDEN");
    for (const act of [send, revise, accept, decline]) refused(await act(otherRep, quote.id, 2), 403, "FORBIDDEN");
    refused(await accept(otherRep, quote.id, { expectedVersion: 2, updateDealAmount: true }), 403, "FORBIDDEN");
    assert.equal(ok(await get(rep, quote.id)).status, "SENT");
    assert.equal((await readDeal(dealId)).amount, before.amount);

    const { version } = await readDeal(dealId);
    assert.equal((await call("DELETE", T.deal, { path: `${at(T.deal, { dealId })}?expectedVersion=${version}`, as: owner })).status, 204);
    assert.equal(ok(await get(rep, quote.id)).deal.archived, true, "an archived deal's quotes stay readable");
    refused(await create(rep, dealId), 409, "DEAL_ARCHIVED");
    refused(await accept(rep, quote.id, 2), 409, "DEAL_ARCHIVED");
  });

  await t.test("a contact the reader cannot see is not named", async () => {
    const cara = await contact("Cara");
    const { id: dealId } = await deal({ contacts: [{ contactId: cara.id, isPrimary: true }] });
    const quote = await fresh({ contactId: cara.id }, dealId);
    await admin.query("update contacts set owner_membership_id = $2 where id = $1", [cara.id, ownerId]);
    assert.deepEqual(ok(await get(rep, quote.id)).contact, { id: cara.id, name: null, restricted: true });
  });

  await t.test("the deal's list pages without gaps or repeats", async () => {
    const { id: dealId } = await deal();
    const made = [];
    for (let i = 0; i < 5; i += 1) made.unshift((await fresh({}, dealId)).id);
    const seen = [];
    let cursor = "";
    do {
      const page = await list(rep, dealId, `?limit=2${cursor && `&cursor=${cursor}`}`);
      seen.push(...ok(page).map((row) => row.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, made);
    const first = await list(rep, dealId, "?limit=2");
    refused(await list(rep, (await deal()).id, `?limit=2&cursor=${first.body.nextCursor}`), 400, "INVALID_INPUT", "another deal's cursor");
    for (const wrong of ["?limit=0", "?limit=101", "?cursor=x", "?status=SENT"]) refused(await list(rep, dealId, wrong), 400, "INVALID_INPUT", wrong);
  });
});
