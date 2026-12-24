import assert from "node:assert/strict";
import { test } from "node:test";
import { CsvProblem, parseCsv } from "../dist/data-transfer/csv.js";
import { csvCell, toCsv } from "../dist/platform/csv.js";
import { exportLayout, isoInZone } from "../dist/data-transfer/export-format.js";
import { checkMapping, suggestMapping } from "../dist/data-transfer/imports.js";

const bytes = (text) => new TextEncoder().encode(text);
const refused = (input) => {
  try {
    parseCsv(typeof input === "string" ? bytes(input) : input);
  } catch (error) {
    assert.ok(error instanceof CsvProblem, String(error));
    return { reason: error.reason, line: error.line };
  }
  assert.fail("The file was accepted.");
};

// TC-DAT-001 AC-DAT-001: CSV parsing under BR-DAT-001 (encodings, delimiters, quoting, limits, malformed rows).
test("TC-DAT-001 CSV parsing", async (t) => {
  await t.test("comma, semicolon and tab are detected from the header; ties and single columns are commas", () => {
    assert.equal(parseCsv(bytes("a,b\n1,2\n")).delimiter, ",");
    assert.deepEqual(parseCsv(bytes("a;b\n1;2\n")).rows, [["1", "2"]]);
    assert.deepEqual(parseCsv(bytes("a\tb\n1\t2")).rows, [["1", "2"]]);
    assert.equal(parseCsv(bytes("a,b;c\n1,2;3")).delimiter, ",");
    assert.deepEqual(parseCsv(bytes("only\nx\ny")), { delimiter: ",", headers: ["only"], rows: [["x"], ["y"]] });
    // A delimiter inside a quoted header does not count.
    assert.equal(parseCsv(bytes('"a,b,c";d\n1;2')).delimiter, ";");
  });

  await t.test("RFC 4180 quoting: delimiters, doubled quotes and line breaks inside quotes; CRLF, LF and CR", () => {
    const parsed = parseCsv(bytes('Name,Note\r\n"Smith, Jo","said ""hi""\r\nthen left"\r\nLee,\r\n'));
    assert.deepEqual(parsed.rows, [["Smith, Jo", 'said "hi"\r\nthen left'], ["Lee", ""]]);
    assert.deepEqual(parseCsv(bytes("a,b\r1,2\r3,4")).rows, [["1", "2"], ["3", "4"]]);
    assert.deepEqual(parseCsv(bytes('a,b\n"",""\n')).rows, [["", ""]]);
  });

  await t.test("UTF-8 with a byte-order mark, accents and emoji; blank lines are skipped; header names are trimmed", () => {
    const parsed = parseCsv(bytes("\uFEFF Prénom ,Nom\n\nZoë,Ünal 🚀\n\n"));
    assert.deepEqual(parsed.headers, ["Prénom", "Nom"]);
    assert.deepEqual(parsed.rows, [["Zoë", "Ünal 🚀"]]);
  });

  await t.test("NOT_UTF8 for Latin-1 bytes, UTF-16 and binary", () => {
    assert.equal(refused(new Uint8Array([0x4e, 0x61, 0x6d, 0x65, 0x0a, 0x5a, 0x6f, 0xeb])).reason, "NOT_UTF8");
    const utf16 = Buffer.from("\uFEFFName\nZoe", "utf16le");
    assert.equal(refused(new Uint8Array(utf16)).reason, "NOT_UTF8");
    assert.equal(refused(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])).reason, "NOT_UTF8");
  });

  await t.test("NO_HEADER for an empty file, blank lines or an empty header; NO_ROWS for a header alone", () => {
    assert.equal(refused("").reason, "NO_HEADER");
    assert.equal(refused("\n\n\r\n").reason, "NO_HEADER");
    assert.equal(refused(" , ,\n1,2,3").reason, "NO_HEADER");
    assert.equal(refused("Name,Email\n").reason, "NO_ROWS");
  });

  await t.test("MALFORMED_ROW with the line: width, unclosed quote, text after a quote, a bare quote", () => {
    assert.deepEqual(refused("a,b\n1,2\n3\n"), { reason: "MALFORMED_ROW", line: 3 });
    assert.deepEqual(refused("a,b\n1,2,3"), { reason: "MALFORMED_ROW", line: 2 });
    assert.deepEqual(refused('a,b\n1,"2\n3,4\n'), { reason: "MALFORMED_ROW", line: 2 });
    assert.deepEqual(refused('a,b\n"x\ny",2\n"z"q,4'), { reason: "MALFORMED_ROW", line: 4 });
    assert.deepEqual(refused('a,b\n5" screen,2'), { reason: "MALFORMED_ROW", line: 2 });
  });

  await t.test("limits: 100 columns, 10,000 rows, 10,000 characters a cell, 5 MiB", () => {
    const header = (n) => Array.from({ length: n }, (_, i) => `c${i}`).join(",");
    assert.equal(parseCsv(bytes(`${header(100)}\n${",".repeat(99)}x`)).headers.length, 100);
    assert.equal(refused(`${header(101)}\n${",".repeat(100)}`).reason, "TOO_MANY_COLUMNS");
    const rows = (n) => `id\n${Array.from({ length: n }, (_, i) => i + 1).join("\n")}`;
    assert.equal(parseCsv(bytes(rows(10_000))).rows.length, 10_000);
    assert.equal(refused(rows(10_001)).reason, "TOO_MANY_ROWS");
    assert.equal(parseCsv(bytes(`a\n${"x".repeat(10_000)}`)).rows[0][0].length, 10_000);
    assert.deepEqual(refused(`a\n${"x".repeat(10_001)}`), { reason: "MALFORMED_ROW", line: 2 });
    assert.deepEqual(refused(`a\n"${"x".repeat(10_001)}"`), { reason: "MALFORMED_ROW", line: 2 });
    assert.equal(refused(new Uint8Array(5 * 1024 * 1024 + 1).fill(0x61)).reason, "TOO_LARGE");
  });
});

// TC-DAT-002 AC-DAT-004 (rules in isolation): suggestions and the mapping check.
test("TC-DAT-002 mapping suggestions and rules", async (t) => {
  const fields = [
    { key: "firstName", label: "First name", required: false, aliases: ["given name"] },
    { key: "lastName", label: "Last name", required: true, aliases: ["surname", "name"] },
    { key: "email", label: "Email", required: false, aliases: ["e-mail"] },
    { key: "phone", label: "Phone", required: false, aliases: ["mobile"] },
    { key: "custom.tier", label: "Tier", required: false, aliases: ["tier"] },
  ];
  const groups = [{ fields: ["email", "phone"], message: "Enter an email address or a phone number." }];
  const job = { entity: "LEAD", headers: ["Given Name", "SURNAME", "E-Mail", "Mobile", "Name", "Notes", "tier"] };

  await t.test("columns match by key, label or alias, ignoring case, spaces and punctuation; each field once", () => {
    assert.deepEqual(suggestMapping(job.headers, fields).columns, [
      { index: 0, field: "firstName" },
      { index: 1, field: "lastName" },
      { index: 2, field: "email" },
      { index: 3, field: "phone" },
      { index: 4, field: null },
      { index: 5, field: null },
      { index: 6, field: "custom.tier" },
    ]);
  });

  const code = (columns, extra = {}) => {
    try {
      checkMapping(job, fields, groups, { columns, ...extra });
      return "OK";
    } catch (error) {
      return error.getResponse?.().error?.code ?? String(error);
    }
  };
  await t.test("MAPPING_INVALID: unknown field, field twice, column twice, column outside the file, companies for leads", () => {
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 2, field: "nope" }]), "MAPPING_INVALID");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 4, field: "lastName" }, { index: 2, field: "email" }]), "MAPPING_INVALID");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 1, field: null }, { index: 2, field: "email" }]), "MAPPING_INVALID");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 7, field: "email" }]), "MAPPING_INVALID");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 2, field: "email" }], { createMissingCompanies: true }), "MAPPING_INVALID");
  });
  await t.test("MAPPING_INCOMPLETE: required field or group unmapped; complete mappings pass", () => {
    assert.equal(code([{ index: 2, field: "email" }]), "MAPPING_INCOMPLETE");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 0, field: "firstName" }]), "MAPPING_INCOMPLETE");
    assert.equal(code([]), "MAPPING_INCOMPLETE");
    assert.equal(code([{ index: 1, field: "lastName" }, { index: 3, field: "phone" }]), "OK");
    assert.deepEqual(checkMapping(job, fields, groups, { columns: [{ index: 3, field: "phone" }, { index: 1, field: "lastName" }] }), {
      columns: [{ index: 1, field: "lastName" }, { index: 3, field: "phone" }],
      createMissingCompanies: false,
    });
  });
});

// TC-DAT-001 AC-DAT-014 and BR-DAT-013: export cells: formula neutralization, quoting, dates, names and amounts.
test("TC-DAT-001 export cells", async (t) => {
  await t.test("AC-DAT-014: every cell starting with =, +, -, @, a tab or a carriage return gets a single quote", () => {
    for (const lead of ["=", "+", "-", "@", "\t", "\r"]) assert.ok(csvCell(`${lead}1+1`).replace(/^"/, "").startsWith(`'${lead}`), JSON.stringify(lead));
    assert.equal(csvCell("plain"), "plain");
    assert.equal(csvCell("a,b"), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell("two\nlines"), '"two\nlines"');
    assert.equal(csvCell("=HYPERLINK(\"x\")"), '"\'=HYPERLINK(""x"")"');
    assert.equal(toCsv([["a"], ["b"]]), "\uFEFFa\r\nb\r\n");
  });

  await t.test("instants are ISO 8601 in the workspace time zone, across a clock change", () => {
    assert.equal(isoInZone(new Date("2026-12-22T03:30:00Z"), "Asia/Dhaka"), "2026-12-22T09:30:00+06:00");
    assert.equal(isoInZone(new Date("2026-07-01T12:00:00Z"), "Europe/London"), "2026-07-01T13:00:00+01:00");
    assert.equal(isoInZone(new Date("2026-01-01T12:00:00Z"), "Europe/London"), "2026-01-01T12:00:00+00:00");
    assert.equal(isoInZone(new Date("2026-01-01T00:00:00Z"), "UTC"), "2026-01-01T00:00:00+00:00");
    assert.equal(isoInZone(new Date("2026-03-01T00:00:00Z"), "Asia/Kolkata"), "2026-03-01T05:30:00+05:30");
  });

  await t.test("names, labels, hidden references, many values and a currency column", () => {
    const fields = [
      { key: "title", label: "Title", type: "text" },
      { key: "amount", label: "Amount", type: "money" },
      { key: "custom.budget", label: "Budget", type: "money" },
      { key: "owner", label: "Owner", type: "membership" },
      { key: "company", label: "Company", type: "reference" },
      { key: "tags", label: "Tags", type: "enum", options: [{ value: "t1", label: "VIP" }, { value: "t2", label: "=Hot" }] },
      { key: "state", label: "State", type: "enum", options: [{ value: "open", label: "Open" }] },
      { key: "closedAt", label: "Closed", type: "timestamp" },
      { key: "expectedCloseDate", label: "Expected close date", type: "date" },
    ].map((field) => ({ source: "COLUMN", operators: [], filterable: true, sortable: false, ...field }));
    const layout = exportLayout(fields.map((field) => field.key), { fields, timeZone: "UTC", currency: "EUR" });
    assert.deepEqual(layout.header, ["Title", "Amount", "Currency", "Budget", "Owner", "Company", "Tags", "State", "Closed", "Expected close date"]);
    assert.equal(layout.headerLine(), "\uFEFFTitle,Amount,Currency,Budget,Owner,Company,Tags,State,Closed,Expected close date\r\n");
    const names = new Map([["m1", "Olga Owner"]]);
    const references = new Map([["c1", "Acme"]]);
    const row = ["Deal", "10.50", "3", "m1", "c1", ["t1", "t2"], "open", new Date("2026-02-03T04:05:06Z"), "2026-03-31"];
    assert.equal(layout.line(row, names, references), "Deal,10.50,EUR,3,Olga Owner,Acme,VIP; =Hot,Open,2026-02-03T04:05:06+00:00,2026-03-31\r\n");
    assert.deepEqual(layout.memberIds([row, [null, null, null, "m2"]]), ["m1", "m2"]);
    const hidden = [null, null, null, "m9", "c9", [], "gone", "2026-02-03T04:05:06Z", null];
    assert.equal(layout.line(hidden, names, references), ",,,,,,,gone,2026-02-03T04:05:06+00:00,\r\n", "unknown member and hidden company export empty; no amount, no currency");
    const formula = exportLayout(["tags"], { fields, timeZone: "UTC", currency: "EUR" });
    assert.equal(formula.line([["t2"]], names, references), "'=Hot\r\n", "a label that looks like a formula is neutralized too");
    assert.throws(() => exportLayout(["nope"], { fields, timeZone: "UTC", currency: "EUR" }), /Unknown export field/);
  });
});
