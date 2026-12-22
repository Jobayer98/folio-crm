import assert from "node:assert/strict";
import { test } from "node:test";
import { applyCustomValues, parseCustomValue } from "@folio/contracts/custom-values";

const field = (type, extra = {}) => ({
  key: extra.key ?? type.toLowerCase(),
  label: extra.label ?? type,
  type,
  numberScale: type === "NUMBER" ? (extra.numberScale ?? 2) : null,
  required: false,
  archived: false,
  options: null,
  ...extra,
});
const options = [{ key: "BOX", archived: false }, { key: "BAG", archived: false }, { key: "OLD", archived: true }];
const accepts = (f, raw, expected, region = "GB", current) => {
  const parsed = parseCustomValue(f, raw, region, current);
  assert.equal(parsed.ok, true, `${f.type} ${JSON.stringify(raw)}: ${parsed.message}`);
  assert.deepEqual(parsed.value, expected);
};
const refuses = (f, raw, region = "GB", current) => {
  const parsed = parseCustomValue(f, raw, region, current);
  assert.equal(parsed.ok, false, `${f.type} ${JSON.stringify(raw)} should be refused`);
  assert.ok(parsed.message.length > 0);
};

// TC-CFG-003 AC-CFG-006: every type and bound, normalized the same in the browser and on the server.
test("TC-CFG-003 AC-CFG-006 values of every type and their bounds", () => {
  const text = field("TEXT");
  accepts(text, "  Badge 42 ", "Badge 42");
  accepts(text, "   ", null);
  accepts(text, "é".repeat(255), "é".repeat(255));
  refuses(text, "x".repeat(256));
  refuses(text, "bell\u0007");
  refuses(text, 42);

  const long = field("LONG_TEXT");
  accepts(long, "line one\r\nline two\n", "line one\nline two");
  accepts(long, "x".repeat(10000), "x".repeat(10000));
  refuses(long, "x".repeat(10001));
  refuses(long, "nul\u0000");

  const number = field("NUMBER", { numberScale: 2 });
  accepts(number, "42", "42");
  accepts(number, " -12.50 ", "-12.50");
  accepts(number, 7.25, "7.25");
  accepts(number, "999999999999999.99", "999999999999999.99");
  accepts(number, "", null);
  refuses(number, "1000000000000000");
  refuses(number, "1.234");
  refuses(number, "1e5");
  refuses(number, "007");
  refuses(number, Number.NaN);
  refuses(number, true);
  const whole = field("NUMBER", { key: "whole", numberScale: 0 });
  accepts(whole, "15", "15");
  refuses(whole, "1.5");

  const money = field("MONEY");
  accepts(money, "1500.50", "1500.50");
  accepts(money, 1500, "1500");
  refuses(money, "-1");
  refuses(money, "1.555");
  refuses(money, "10000000000000000");

  const date = field("DATE");
  accepts(date, "2027-03-31", "2027-03-31");
  refuses(date, "2027-02-30");
  refuses(date, "1999-12-31");
  refuses(date, "31/03/2027");

  const yes = field("BOOLEAN");
  accepts(yes, false, false);
  refuses(yes, "true");

  const select = field("SELECT", { options });
  accepts(select, "BOX", "BOX");
  refuses(select, "NOPE");
  refuses(select, "OLD", "GB");
  accepts(select, "OLD", "OLD", "GB", "OLD");
  refuses(select, ["BOX"]);

  const multi = field("MULTI_SELECT", { options });
  accepts(multi, ["BOX", "BAG"], ["BOX", "BAG"]);
  accepts(multi, [], null);
  refuses(multi, ["BOX", "BOX"]);
  refuses(multi, ["OLD"]);
  accepts(multi, ["OLD", "BOX"], ["OLD", "BOX"], "GB", ["OLD"]);
  refuses(multi, "BOX");
  const many = field("MULTI_SELECT", { options: Array.from({ length: 21 }, (_, i) => ({ key: `K${i}`, archived: false })) });
  refuses(many, Array.from({ length: 21 }, (_, i) => `K${i}`));

  const url = field("URL");
  accepts(url, "https://example.com/a", "https://example.com/a");
  refuses(url, "javascript:alert(1)");
  refuses(url, "example.com");
  refuses(url, `https://example.com/${"a".repeat(2048)}`);

  const email = field("EMAIL");
  accepts(email, " Billing@Example.com ", "Billing@Example.com");
  refuses(email, "not-an-email");

  const phone = field("PHONE");
  accepts(phone, "020 7946 0018", "+442079460018", "GB");
  accepts(phone, "+49 30 901820", "+4930901820", null);
  refuses(phone, "020 7946 0018", null);
  refuses(phone, "12");

  for (const f of [text, number, date, select, multi, url, email, phone]) accepts(f, null, null);
});

// TC-CFG-003 AC-CFG-006 and AC-CFG-007: unknown and archived keys, required on create and on clear, size, changed keys.
test("TC-CFG-003 AC-CFG-007 applying values to a record", () => {
  const fields = [
    field("TEXT", { key: "badge", label: "Badge", required: true }),
    field("NUMBER", { key: "volume", label: "Volume" }),
    field("TEXT", { key: "old_code", label: "Old code", archived: true }),
    field("TEXT", { key: "old_required", label: "Old required", required: true, archived: true }),
  ];
  const create = (input, enforceRequired = true) => applyCustomValues(fields, input, { mode: "create", region: "GB", enforceRequired });
  const update = (input, current) => applyCustomValues(fields, input, { mode: "update", current, region: "GB", enforceRequired: true });

  assert.deepEqual(create({ badge: " B1 ", volume: "3" }), { ok: true, values: { badge: "B1", volume: "3" }, changed: ["badge", "volume"] });
  assert.deepEqual(create({ volume: "3" }), { ok: false, code: "INVALID_INPUT", errors: { "customFields.badge": "Enter Badge." } });
  assert.deepEqual(create(undefined), { ok: false, code: "INVALID_INPUT", errors: { "customFields.badge": "Enter Badge." } });
  assert.equal(create({ volume: "3" }, false).ok, true, "system creates need not supply required values");
  assert.deepEqual(create({ badge: "B", nope: "x" }), { ok: false, code: "CUSTOM_FIELD_UNKNOWN", errors: { "customFields.nope": "This record type has no field with this key." } });
  const archived = create({ badge: "B", old_code: "x" });
  assert.equal(archived.code, "CUSTOM_FIELD_ARCHIVED");
  assert.ok(archived.errors["customFields.old_code"]);
  const both = create({ badge: "B", old_code: "x", nope: 1 });
  assert.equal(both.code, "CUSTOM_FIELD_UNKNOWN");
  assert.equal(Object.keys(both.errors).length, 2);
  assert.deepEqual(create({ badge: "B", volume: "1.234" }).errors, { "customFields.volume": "Enter a number below 1,000,000,000,000,000 with at most 2 decimals, such as 42.5." });

  // Update: patch semantics, archived values kept, required not cleared, old records stay editable.
  const current = { badge: "B1", old_code: "legacy" };
  assert.deepEqual(update({ volume: "5" }, current), { ok: true, values: { badge: "B1", old_code: "legacy", volume: "5" }, changed: ["volume"] });
  assert.deepEqual(update({ badge: null }, current).errors, { "customFields.badge": "Enter Badge." });
  assert.deepEqual(update({ badge: "  " }, current).errors, { "customFields.badge": "Enter Badge." });
  assert.deepEqual(update({ volume: "5" }, {}), { ok: true, values: { volume: "5" }, changed: ["volume"] }, "stored before Badge became required");
  assert.deepEqual(update({ volume: null }, { badge: "B", volume: "5" }), { ok: true, values: { badge: "B" }, changed: ["volume"] });
  assert.deepEqual(update({ badge: "B1" }, current), { ok: true, values: current, changed: [] });
  assert.deepEqual(update(undefined, current), { ok: true, values: current, changed: [] });

  // 64 KiB together.
  const wide = Array.from({ length: 10 }, (_, i) => field("LONG_TEXT", { key: `long_${i}`, label: `Long ${i}` }));
  const big = Object.fromEntries(wide.map((f) => [f.key, "x".repeat(7000)]));
  const tooBig = applyCustomValues(wide, big, { mode: "create", region: null, enforceRequired: true });
  assert.equal(tooBig.ok, false);
  assert.ok(tooBig.errors.customFields);
});
