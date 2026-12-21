import assert from "node:assert/strict";
import { test } from "node:test";
import { applyMapping, mappingComplete, mappingRules } from "@folio/contracts/acquisition";

const valid = (rules) => mappingRules.safeParse(rules);
const issue = (rules) => {
  const parsed = valid(rules);
  assert.equal(parsed.success, false, JSON.stringify(rules));
  return { path: parsed.error.issues[0].path.join("."), message: parsed.error.issues[0].message };
};

// TC-ACQ-002 AC-ACQ-004: the mapping grammar (Acquisition §11). Pure; no stack needed.
test("TC-ACQ-002 mapping grammar", async (t) => {
  await t.test("AC-ACQ-004 saving refuses unknown targets, long paths, unknown transforms and a second rule for a target", () => {
    assert.equal(issue([{ from: "a", to: "nickname" }]).path, "0.to");
    assert.equal(issue([{ from: "a".repeat(201), to: "email" }]).path, "0.from");
    assert.equal(issue([{ from: Array.from({ length: 11 }, () => "a").join("."), to: "email" }]).path, "0.from");
    for (const from of ["", "a..b", "a b", "a.$where", "__proto__.x.y{}", "a/b"]) {
      assert.equal(valid([{ from, to: "email" }]).success, false, from);
    }
    assert.equal(issue([{ from: "a", to: "email", transforms: [{ op: "eval", code: "1" }] }]).path, "0.transforms.0.op");
    assert.equal(issue([{ from: "a", to: "email", transforms: [{ op: "trim", extra: 1 }] }]).path, "0.transforms.0");
    assert.equal(issue([{ from: "a", to: "email" }, { from: "b", to: "email" }]).path, "1.to");
    assert.equal(issue([{ from: "a", to: "fullName" }, { from: "b", to: "lastName" }]).path, "1.to");
    assert.equal(issue([]).path, "");
    assert.equal(issue(Array.from({ length: 51 }, (_, i) => ({ from: `f${i}`, to: "email" }))).path, "");
    assert.equal(valid([{ from: "a", to: "phone", transforms: [{ op: "phone", region: "XX" }] }]).success, false);
    assert.equal(valid([{ from: "a", to: "email", transforms: [{ op: "truncate", length: 0 }] }]).success, false);
    assert.equal(valid([{ from: "a", to: "email", transforms: [{ op: "mapValue", table: {} }] }]).success, false);
    const big = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, "v"]));
    assert.equal(valid([{ from: "a", to: "email", transforms: [{ op: "mapValue", table: big }] }]).success, false);
    // Valid: array indexes, every attribution key once, the full set of transforms.
    assert.equal(
      valid([
        { from: "answers.0.value", to: "fullName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
        { from: "contact.email", to: "email", transforms: [{ op: "lowercase" }] },
        { from: "contact.phone", to: "phone", transforms: [{ op: "phone", region: "GB" }] },
        { from: "utm_source", to: "attribution.utmSource", transforms: [{ op: "mapValue", table: { fb: "Facebook" }, otherwise: "keep" }] },
        { from: "company", to: "companyName", transforms: [{ op: "default", value: "Unknown" }, { op: "truncate", length: 100 }] },
      ]).success,
      true,
    );
  });

  await t.test("a mapping is complete with a last name and an email or phone", () => {
    assert.equal(mappingComplete([{ from: "a", to: "lastName" }, { from: "b", to: "email" }]), true);
    assert.equal(mappingComplete([{ from: "a", to: "fullName" }, { from: "b", to: "phone" }]), true);
    assert.equal(mappingComplete([{ from: "a", to: "lastName" }]), false);
    assert.equal(mappingComplete([{ from: "a", to: "firstName" }, { from: "b", to: "email" }]), false);
  });

  const rules = [
    { from: "name", to: "fullName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
    { from: "contact.email", to: "email", transforms: [{ op: "trim" }] },
    { from: "contact.phone", to: "phone" },
    { from: "answers.1.value", to: "companyName" },
    { from: "utm.source", to: "attribution.utmSource", transforms: [{ op: "mapValue", table: { fb: "Facebook" } }] },
  ];

  await t.test("applies paths, array indexes, every transform and the name split", () => {
    const result = applyMapping(
      rules,
      { name: "  Mary   Ann  Smith ", contact: { email: " mary@example.com ", phone: "07911 123456" }, answers: [{ value: "x" }, { value: "Acme" }], utm: { source: "fb" } },
      "GB",
    );
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.fields, {
      firstName: "Mary Ann",
      lastName: "Smith",
      email: "mary@example.com",
      phone: "+447911123456",
      companyName: "Acme",
      attribution: { utmSource: "Facebook" },
    });
    const one = applyMapping([{ from: "n", to: "fullName" }, { from: "e", to: "email" }], { n: "Cher", e: "c@example.com" }, null);
    assert.deepEqual([one.fields.firstName, one.fields.lastName], [undefined, "Cher"], "one word is the last name");
    const steps = applyMapping(
      [
        { from: "l", to: "lastName", transforms: [{ op: "lowercase" }, { op: "truncate", length: 3 }] },
        { from: "missing", to: "companyName", transforms: [{ op: "default", value: "Walk-in" }] },
        { from: "p", to: "phone", transforms: [{ op: "phone", region: "US" }] },
        { from: "s", to: "attribution.utmMedium", transforms: [{ op: "mapValue", table: { a: "b" }, otherwise: "empty" }] },
        { from: "n", to: "attribution.campaign" },
        { from: "b", to: "consentTextRef" },
      ],
      { l: "SMITHERS", p: "(201) 555-0123", s: "zzz", n: 42, b: true },
      "GB",
    );
    assert.equal(steps.fields.lastName, "smi");
    assert.equal(steps.fields.companyName, "Walk-in", "default fills a missing path");
    assert.equal(steps.fields.phone, "+12015550123", "the rule's region wins over the workspace's");
    assert.equal(steps.fields.attribution.utmMedium, undefined, "no match and otherwise empty");
    assert.deepEqual(steps.warnings.map((warning) => warning.code), ["VALUE_NOT_IN_TABLE"]);
    assert.equal(steps.fields.attribution.campaign, "42", "numbers are read as text");
    assert.equal(steps.fields.consentTextRef, "true");
  });

  await t.test("rejection codes from the closed list", () => {
    const codes = (body, region = "GB", mapping = rules) => applyMapping(mapping, body, region).errors.map((error) => `${error.target}:${error.code}`);
    assert.deepEqual(codes({ name: { first: "A" }, contact: { email: "a@example.com" } }), ["fullName:PATH_NOT_SCALAR", "lastName:LAST_NAME_MISSING"]);
    assert.deepEqual(codes({ name: "Smith", contact: {} }), ["emailOrPhone:EMAIL_OR_PHONE_MISSING"]);
    assert.deepEqual(codes({ name: "Smith", contact: { email: "nope" } }), ["email:EMAIL_INVALID"]);
    assert.deepEqual(codes({ name: "Smith", contact: { phone: "12" } }), ["phone:PHONE_INVALID"]);
    assert.deepEqual(codes({ name: "Smith", contact: { phone: "07911 123456" } }, null), ["phone:PHONE_INVALID"], "a local number needs a region");
    assert.deepEqual(codes({ name: `${"a".repeat(201)} Smith`, contact: { email: "a@example.com" } }), ["fullName:FIELD_TOO_LONG", "lastName:LAST_NAME_MISSING"]);
    assert.deepEqual(codes({ name: "Smith", contact: { email: "a@example.com" }, answers: [{}, { value: "c".repeat(201) }] }), ["companyName:FIELD_TOO_LONG"]);
    // Attribution is cut at 500 with a warning rather than rejecting the lead.
    const long = applyMapping(rules, { name: "Smith", contact: { email: "a@example.com" }, utm: { source: "u".repeat(600) } }, "GB");
    assert.deepEqual(long.errors, []);
    assert.equal(long.fields.attribution.utmSource.length, 500);
    assert.deepEqual(
      long.warnings.filter((warning) => warning.target === "attribution.utmSource").map((warning) => warning.code),
      ["VALUE_NOT_IN_TABLE", "TRUNCATED"],
    );
    const missing = applyMapping(rules, { contact: { email: "a@example.com" } }, "GB");
    assert.ok(missing.warnings.some((warning) => warning.target === "fullName" && warning.code === "PATH_MISSING"));
    const date = applyMapping([{ from: "d", to: "submittedAt" }, { from: "n", to: "lastName" }, { from: "e", to: "email" }], { d: "yesterday", n: "X", e: "x@example.com" }, null);
    assert.deepEqual(date.warnings.map((warning) => warning.code), ["DATE_INVALID"]);
  });

  await t.test("nothing is evaluated: paths reach only own data, never prototypes or code", () => {
    // A template-looking value, built so the source holds no template placeholder.
    const expression = ["$", "{1+1}"].join("");
    const body = JSON.parse(`{"__proto__": {"polluted": "yes"}, "constructor": "c", "n": "${expression}", "e": "a@example.com"}`);
    const result = applyMapping(
      [{ from: "n", to: "lastName" }, { from: "e", to: "email" }, { from: "constructor", to: "companyName" }, { from: "toString", to: "firstName" }],
      body,
      null,
    );
    assert.equal(result.fields.lastName, expression, "kept as text");
    assert.equal(result.fields.companyName, "c", "an own key named constructor is plain data");
    assert.equal(result.fields.firstName, undefined, "inherited members are not read");
    assert.equal({}.polluted, undefined);
  });
});
