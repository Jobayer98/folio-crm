import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { countSegmentInput, createSegmentInput, deleteSegmentQuery, updateSegmentInput } from "@folio/contracts/marketing";
import { isGrantable } from "@folio/contracts/tenancy";
import { leads } from "@folio/database/schema/leads";
import { eq, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { checkStored, companiesIn } from "../dist/marketing/people.js";
import { hasRoom, readableEntities, segmentChange } from "../dist/marketing/rules.js";
import { conditionCounts } from "../dist/platform/public.js";
import { can } from "../dist/tenancy/permissions.js";

// The web app's own decisions, run without a browser.
const ts = createRequire(import.meta.url)("typescript");
const source = readFileSync(new URL("../../web/features/segments/words.ts", import.meta.url), "utf8");
let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
for (const name of ["@folio/contracts/analytics", "@folio/contracts/marketing"]) outputText = outputText.replaceAll(`"${name}"`, `"${import.meta.resolve(name)}"`);
const { changesOf, companiesNamed, entitiesFor, matchWords, nameProblem } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const WS = "11111111-1111-4111-8111-111111111111";
const ACME = "22222222-2222-4222-8222-222222222222";
const BOLT = "33333333-3333-4333-8333-333333333333";
const leaf = (field, operator, value) => ({ field, operator, value });
const all = (...children) => ({ op: "and", children });
const any = (...children) => ({ op: "or", children });
const text = { key: "lastName", label: "Last name", type: "text", operators: ["contains", "eq", "isNull"], filterable: true, sortable: false, column: sql`${leads.lastName}` };
const company = { key: "company", label: "Company", type: "reference", reference: "company", operators: ["eq", "in", "isNull"], filterable: true, sortable: false, column: sql`${leads.id}` };
const clark = all(leaf("lastName", "eq", "Clark"));

test("TC-MKT-001 AC-MKT-001 BR-MKT-001 a segment needs a name of 1 to 80 characters, contacts or leads, and a condition", () => {
  const taken = (change = {}) => createSegmentInput.safeParse({ name: "Retail in NJ", entity: "CONTACT", filter: clark, ...change });
  assert.ok(taken().success);
  assert.ok(taken({ entity: "LEAD" }).success);
  assert.equal(taken({ name: "  Retail  " }).data.name, "Retail");
  assert.ok(taken({ name: "x" }).success);
  assert.ok(taken({ name: "x".repeat(80) }).success);
  assert.ok(taken({ name: "\u{1F33D}".repeat(80) }).success, "characters, not their halves");
  for (const wrong of [{ name: "" }, { name: "   " }, { name: "x".repeat(81) }, { name: "a\u0000b" }, { name: undefined }, { name: 7 }, { entity: "DEAL" }, { entity: "contact" }, { entity: undefined }, { filter: undefined }, { filter: null }, { filter: "[]" }, { workspaceId: WS }]) {
    assert.equal(taken(wrong).success, false, JSON.stringify(wrong));
  }
  assert.ok(countSegmentInput.safeParse({ entity: "LEAD", filter: clark }).success);
  assert.equal(countSegmentInput.safeParse({ entity: "LEAD" }).success, false);
  assert.equal(countSegmentInput.safeParse({ entity: "LEAD", filter: clark, name: "x" }).success, false);
});

test("TC-MKT-001 a change names the version it was made on and changes something, but never the kind of record", () => {
  const taken = (input) => updateSegmentInput.safeParse(input).success;
  assert.ok(taken({ expectedVersion: 1, name: "New" }));
  assert.ok(taken({ expectedVersion: 2147483647, filter: clark }));
  for (const wrong of [{ expectedVersion: 1 }, { name: "New" }, { expectedVersion: 0, name: "New" }, { expectedVersion: 2147483648, name: "New" }, { expectedVersion: "1", name: "New" }, { expectedVersion: 1, name: "New", entity: "LEAD" }, { expectedVersion: 1, name: "" }]) {
    assert.equal(taken(wrong), false, JSON.stringify(wrong));
  }
  const deletes = (expectedVersion) => deleteSegmentQuery.safeParse({ expectedVersion }).success;
  assert.ok(deletes("1") && deletes("2147483647"));
  for (const wrong of [undefined, "", "0", "01", "-1", "1.5", "2147483648", "9999999999", ["1", "2"]]) assert.equal(deletes(wrong), false, String(wrong));
});

test("TC-MKT-001 AC-MKT-001 BR-MKT-001 the hundredth segment fits and the next one does not", () => {
  assert.deepEqual([0, 99, 100, 101].map(hasRoom), [true, true, false, false]);
});

test("TC-MKT-001 BR-MKT-010 Owners, Admins and Managers build segments, of the records they can read", () => {
  assert.deepEqual(["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"].map((role) => can({ role }, "segments.manage")), [true, true, true, false, false]);
  assert.deepEqual(["OWNER", "ADMIN", "MANAGER", "REP"].map((role) => can({ role }, "segments.read")), [true, true, true, false]);
  const reader = { role: "CUSTOM", grants: new Map([["segments.read", null]]) };
  assert.deepEqual([can(reader, "segments.read"), can(reader, "segments.manage")], [true, false], "a custom role may look, never change");
  assert.deepEqual(["segments.read", "segments.manage"].map(isGrantable), [true, false]);
  for (const reason of ["PLAN", "NOT_INCLUDED"]) assert.equal(can({ role: "OWNER", closed: new Map([["marketing", reason]]) }, "segments.manage"), false, "a closed module");
  const entities = (...held) => readableEntities((permission) => held.includes(permission));
  assert.deepEqual(entities("contacts.read", "leads.read"), ["CONTACT", "LEAD"]);
  assert.deepEqual(entities("leads.read"), ["LEAD"]);
  assert.deepEqual(entities("contacts.update"), []);
  const closedLeads = { role: "OWNER", closed: new Map([["leads", "PLAN"]]) };
  assert.deepEqual(readableEntities((permission) => can(closedLeads, permission)), ["CONTACT"]);
});

test("TC-MKT-001 a save writes only what differs, and the audit entry keeps no condition values", () => {
  const kept = { name: "Clarks", filter: clark };
  assert.equal(segmentChange(kept, {}), null);
  assert.equal(segmentChange(kept, { name: "Clarks" }), null);
  // The database gives a condition's keys back in its own order.
  assert.equal(segmentChange(kept, { filter: { children: [{ value: "Clark", operator: "eq", field: "lastName" }], op: "and" } }), null);
  assert.deepEqual(segmentChange(kept, { name: "All Clarks", filter: clark }), { values: { name: "All Clarks" }, audit: { name: { old: "Clarks", new: "All Clarks" } } });
  const other = all(leaf("lastName", "eq", "Secret"));
  const changed = segmentChange(kept, { filter: other });
  assert.deepEqual(changed, { values: { filter: other }, audit: { condition: { changed: true } } });
  assert.equal(JSON.stringify(changed.audit).includes("Secret"), false);
  const [one, two] = [leaf("lastName", "eq", "A"), leaf("lastName", "eq", "B")];
  assert.notEqual(segmentChange({ name: "x", filter: any(one, two) }, { filter: any(two, one) }), null, "the order of conditions is the member's");
});

test("TC-MKT-001 a saved condition whose field is gone is a problem, not an error", () => {
  assert.deepEqual(checkStored([text], clark), { filter: clark });
  for (const filter of [all(leaf("custom.gone", "eq", "x")), all(leaf("lastName", "gte", "x")), {}, null, all()]) {
    const { problem } = checkStored([text], filter);
    assert.ok(typeof problem === "string" && problem.length > 0, JSON.stringify(filter));
  }
});

test("TC-MKT-001 AC-MKT-002 the companies a condition names are found at any depth, so that hidden ones can match nobody", () => {
  const filter = any(leaf("company", "eq", ACME), all(leaf("company", "in", [BOLT, ACME]), leaf("company", "isNull", true), leaf("lastName", "eq", BOLT)));
  assert.deepEqual(companiesIn([text, company], [filter, clark]), [ACME, BOLT]);
  assert.deepEqual(companiesIn([text], [filter]), []);
  assert.deepEqual(companiesNamed([filter], [text, company]), [ACME, BOLT], "the page names the same ones");
});

test("TC-MKT-001 AC-MKT-001 counts read the records once for every 20 conditions, keep the owner's rules, and skip a broken condition", async () => {
  const queries = [];
  const dialect = new PgDialect();
  const tx = {
    select: ({ totals }) => ({
      from: (table) => ({
        where: async (mandatory) => {
          assert.equal(table, leads);
          const rendered = dialect.sqlToQuery(totals);
          queries.push({ ...rendered, mandatory: dialect.sqlToQuery(mandatory) });
          const counted = rendered.sql.match(/count\(\*\) filter|null::int/g).map((part) => (part.startsWith("null") ? null : 7));
          return [{ totals: counted }];
        },
      }),
    }),
  };
  const target = { fields: [text, company], table: leads, id: leads.id, workspaceId: WS, timeZone: "UTC", mandatory: eq(leads.workspaceId, WS), visible: { company: new Set([ACME]) } };
  const broken = all(leaf("custom.gone", "eq", "x"));
  const totals = await conditionCounts(tx, target, [...Array(20).fill(clark), broken]);
  assert.deepEqual(totals, [...Array(20).fill(7), null]);
  assert.equal(queries.length, 2);
  for (const { mandatory } of queries) assert.deepEqual(mandatory.params, [WS]);
  assert.deepEqual(await conditionCounts(tx, target, []), []);
  assert.equal(queries.length, 2, "nothing to count, nothing asked");
  // A company the member cannot see matches nobody and its ID never reaches the query.
  await conditionCounts(tx, target, [all(leaf("company", "eq", ACME)), all(leaf("company", "eq", BOLT))]);
  const { params } = queries.at(-1);
  assert.ok(params.includes(ACME));
  assert.equal(params.includes(BOLT), false);
});

test("TC-MKT-001 the form offers the records a member can see and words the count", () => {
  assert.deepEqual(entitiesFor(["segments.manage", "contacts.read", "leads.read"]), ["CONTACT", "LEAD"]);
  assert.deepEqual(entitiesFor(["segments.manage", "leads.read"]), ["LEAD"]);
  assert.deepEqual(entitiesFor([]), []);
  assert.equal(matchWords(0, "CONTACT"), "No contacts match now");
  assert.equal(matchWords(1, "LEAD"), "1 lead matches now");
  assert.equal(matchWords(412, "CONTACT"), "412 contacts match now");
  assert.equal(matchWords(1240, "LEAD"), "1,240 leads match now");
});

test("TC-MKT-001 the form refuses the names the server refuses and sends only what changed", () => {
  assert.equal(nameProblem(" Retail "), null);
  assert.equal(nameProblem("x".repeat(80)), null);
  assert.equal(nameProblem("  "), "Enter a name.");
  assert.equal(nameProblem("x".repeat(81)), "Use up to 80 characters.");
  const opened = { name: "Retail", condition: "{1}" };
  assert.equal(changesOf(opened, { name: " Retail ", condition: "{1}" }), null);
  assert.deepEqual(changesOf(opened, { name: "Shops", condition: "{1}" }), { name: "Shops" });
  assert.deepEqual(changesOf(opened, { name: "Retail", condition: "{2}" }), { condition: "{2}" });
  assert.deepEqual(changesOf({ name: "", condition: null }, { name: "Retail", condition: "{1}" }), { name: "Retail", condition: "{1}" }, "a new one sends both");
});
