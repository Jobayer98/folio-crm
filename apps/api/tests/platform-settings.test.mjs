import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  accentShades, contrastWithWhite, inNetworks, isBlockedDomain, isSensitive, longEnough, normalDomain, normalNetwork, passwordRule, readSettings, settingsChange, settingsChanges, settingsDefaults,
  settingsPermission, settingsSchemas, settingsSections,
} from "@folio/contracts/platform-settings";
import { operatorNoticeKinds } from "@folio/database/schema/operator-console";
import { noticeSwitch } from "../dist/operator-console/notices.js";
import { keptDefaultPlan, loggedChange, testIsOver, testMeaning, testRuns } from "../dist/operator-console/settings-rules.js";
import { branded, mailBody } from "../dist/platform/mail-content.js";
import { sentAs } from "../dist/platform/mail.js";

// The decisions behind the platform settings (BR-OPS-042, BR-OPS-044), without a database.
const server = { supportEmail: "help@example.test", trialDays: 14, graceDays: 7 };
const defaults = settingsDefaults(server);
const accepts = (section, change) => settingsSchemas[section].safeParse({ ...defaults[section], ...change }).success;
const wrong = (section, change) => {
  const result = settingsSchemas[section].safeParse({ ...defaults[section], ...change });
  return result.success ? [] : [...new Set(result.error.issues.map(({ path }) => path[0]))];
};

test("TC-OPS-018 with nothing stored, Folio works as before there were settings", () => {
  for (const section of settingsSections) {
    for (const stored of [undefined, null, {}, [], "x"]) assert.deepEqual(readSettings(section, stored, defaults[section]), { values: defaults[section], broken: [] }, section);
    assert.ok(settingsSchemas[section].safeParse(defaults[section]).success, `${section} can be saved as it is`);
  }
  assert.deepEqual(defaults.security, { administratorCode: true, adminSessionHours: 8, adminIdleMinutes: 30, allowedNetworks: [], userPasswordLength: 12, userSessionDays: 30, userLockAfter: 8 });
  assert.deepEqual(defaults.registration, { mode: "OPEN", blockedDomains: [], workspacesPerUser: 10 });
  assert.deepEqual([defaults.general.supportEmail, defaults.subscriptions.trialDays, defaults.subscriptions.graceDays], ["help@example.test", 14, 7]);
  assert.ok(Object.values(defaults.notifications).every((on) => on === true));
});

test("TC-OPS-018 a broken stored value falls back by itself, and the fields beside it stay", () => {
  const { values, broken } = readSettings("security", { userPasswordLength: 4, allowedNetworks: ["everywhere"], userLockAfter: 5, unknown: 1 }, defaults.security);
  assert.deepEqual(broken.sort(), ["allowedNetworks", "userPasswordLength"]);
  assert.deepEqual(values, { ...defaults.security, userLockAfter: 5 });
});

test("AC-OPS-096 each limit is accepted, and one step beyond it names the field", () => {
  const limits = [
    ["subscriptions", "trialDays", 0, 90], ["subscriptions", "graceDays", 0, 60], ["security", "adminSessionHours", 1, 24], ["security", "adminIdleMinutes", 5, 240],
    ["security", "userPasswordLength", 12, 128], ["security", "userSessionDays", 1, 90], ["security", "userLockAfter", 3, 20], ["registration", "workspacesPerUser", 1, 50],
  ];
  for (const [section, name, min, max] of limits) {
    assert.ok(accepts(section, { [name]: min }) && accepts(section, { [name]: max }), name);
    for (const value of [min - 1, max + 1, min + 0.5, String(min), null, Number.NaN]) assert.deepEqual(wrong(section, { [name]: value }), [name], `${name} ${value}`);
  }
  const lengths = [["general", "platformName", 60], ["branding", "productName", 40], ["branding", "emailFooter", 200], ["email", "senderName", 60]];
  for (const [section, name, max] of lengths) {
    assert.ok(accepts(section, { [name]: "x".repeat(max) }), name);
    assert.deepEqual(wrong(section, { [name]: "x".repeat(max + 1) }), [name]);
  }
  for (const [section, name] of [["general", "platformName"], ["branding", "productName"], ["email", "senderName"]]) assert.deepEqual(wrong(section, { [name]: "  " }), [name]);
  assert.equal(settingsSchemas.general.safeParse({ ...defaults.general, extra: 1 }).success, false, "an unknown field is refused");
  assert.equal(settingsSchemas.general.safeParse({ platformName: "Folio" }).success, false, "a section is saved whole");
});

test("AC-OPS-096 text that could end up in a mail header, a link or a page is refused", () => {
  assert.deepEqual(wrong("email", { senderName: "Folio\r\nBcc: x@example.test" }), ["senderName"]);
  for (const address of ["a@example.test, b@example.test", "a", "a@example.test?bcc=b@example.test"]) assert.deepEqual(wrong("email", { replyTo: address }), ["replyTo"], address);
  for (const address of ["http://status.example.test", "javascript:alert(1)", "https://user:pass@example.test", "status"]) assert.deepEqual(wrong("general", { statusPageUrl: address }), ["statusPageUrl"], address);
  assert.ok(accepts("general", { statusPageUrl: "https://status.example.test/folio" }));
  assert.deepEqual(wrong("general", { billingCurrency: "JPY" }), ["billingCurrency"]);
  assert.deepEqual(wrong("general", { defaultTimezone: "Mars/Olympus" }), ["defaultTimezone"]);
});

test("AC-OPS-096 an accent color must carry white text", () => {
  assert.equal(contrastWithWhite("#ffffff"), 1);
  assert.equal(contrastWithWhite("#000000"), 21);
  // The two greys on either side of 4.5:1.
  assert.ok(accepts("branding", { accentColor: "#767676" }));
  assert.deepEqual(wrong("branding", { accentColor: "#777777" }), ["accentColor"]);
  for (const color of ["red", "#fff", "#12345g", "#1f4fd1;"]) assert.deepEqual(wrong("branding", { accentColor: color }), ["accentColor"], color);
  assert.equal(settingsSchemas.branding.parse({ ...defaults.branding, accentColor: " #1F4FD1 " }).accentColor, "#1f4fd1");
});

test("TC-OPS-018 the shades of an accent color stay readable", () => {
  const luminance = (hex) => 1.05 / contrastWithWhite(hex) - 0.05;
  for (const color of ["#767676", "#1f4fd1", "#000000", "#c2410c", "#008000"]) {
    const { action, hover, active, ink, tint } = accentShades(color);
    assert.equal(action, color);
    assert.ok(contrastWithWhite(hover) >= contrastWithWhite(action) && contrastWithWhite(active) >= contrastWithWhite(hover), color);
    assert.ok((luminance(tint) + 0.05) / (luminance(ink) + 0.05) >= 4.5, `text on its tint for ${color}`);
  }
});

test("AC-OPS-097 security, registration and email need the security permission and a reason", () => {
  const sensitive = settingsSections.filter(isSensitive);
  assert.deepEqual(sensitive, ["security", "registration", "email"]);
  for (const section of settingsSections) assert.equal(settingsPermission(section), sensitive.includes(section) ? "settings.security" : "settings.manage");
  const body = { version: 1, values: {} };
  assert.equal(settingsChange.sensitive.safeParse(body).success, false);
  assert.equal(settingsChange.sensitive.safeParse({ ...body, reason: "123456789 " }).success, false, "9 characters");
  assert.equal(settingsChange.sensitive.safeParse({ ...body, reason: "1234567890" }).success, true);
  assert.equal(settingsChange.sensitive.safeParse({ ...body, reason: "x".repeat(501) }).success, false);
  assert.equal(settingsChange.ordinary.safeParse({ values: {} }).success, false, "the version is needed");
});

test("AC-OPS-098 networks are read in one spelling, and a list that is none is refused", () => {
  const same = [["203.0.113.7", "203.0.113.7"], ["203.0.113.77/24", "203.0.113.0/24"], ["203.0.113.7/32", "203.0.113.7"], ["2001:DB8:0:0::1", "2001:db8::1"], ["2001:db8:1:2::9/48", "2001:db8:1::/48"], ["::ffff:203.0.113.7", "203.0.113.7"], ["10.0.0.0/8", "10.0.0.0/8"]];
  for (const [text, normal] of same) assert.equal(normalNetwork(text), normal, text);
  for (const text of ["0.0.0.0/0", "10.0.0.0/7", "::/0", "256.1.1.1", "1.2.3", "01.2.3.4", "1.2.3.4/33", "1.2.3.4/", "2001:db8::1::2", "2001:db8::/129", "example.com", ""]) assert.equal(normalNetwork(text), null, text);
  assert.deepEqual(wrong("security", { allowedNetworks: ["203.0.113.0/24", "0.0.0.0/0"] }), ["allowedNetworks"]);
  const cleaned = settingsSchemas.security.parse({ ...defaults.security, allowedNetworks: [" 203.0.113.9/24 ", "", "203.0.113.0/24"] });
  assert.deepEqual(cleaned.allowedNetworks, ["203.0.113.0/24"]);
  const many = Array.from({ length: 51 }, (_, index) => `10.0.0.${index}`);
  assert.ok(accepts("security", { allowedNetworks: many.slice(1) }));
  assert.deepEqual(wrong("security", { allowedNetworks: many }), ["allowedNetworks"]);
});

test("AC-OPS-098 an address is inside a list or not, and an empty list lets everybody in", () => {
  const list = ["203.0.113.0/25", "2001:db8:1::/48"];
  for (const address of ["203.0.113.0", "203.0.113.127", "::ffff:203.0.113.5", "2001:db8:1:ffff::1"]) assert.equal(inNetworks(list, address), true, address);
  for (const address of ["203.0.113.128", "203.0.112.255", "2001:db8:2::1", "::1", "unknown", "", null]) assert.equal(inNetworks(list, address), false, String(address));
  for (const address of ["198.51.100.1", null]) assert.equal(inNetworks([], address), true);
});

test("AC-OPS-099 and AC-OPS-110 no setting asks for less than Identity does", () => {
  const twelve = "abcdefghijkl";
  assert.equal(longEnough(twelve, 12), true);
  assert.equal(longEnough(twelve, 13), false);
  assert.equal(longEnough("abcdefghijk", 8), false, "11 characters are too few whatever is set");
  assert.equal(longEnough("😀".repeat(13), 13), true, "characters are counted, not bytes");
  assert.equal(longEnough("x".repeat(129), 12), false);
  assert.equal(passwordRule(12), "Use 12 to 128 characters.");
  assert.equal(passwordRule(128), "Use 128 characters.");
  for (const value of [false, "true", null, undefined]) assert.deepEqual(wrong("security", { administratorCode: value }), ["administratorCode"]);
  assert.equal(readSettings("security", { administratorCode: false }, defaults.security).values.administratorCode, true);
});

test("AC-OPS-101 a blocked domain counts in capitals and for names below it, and for no other", () => {
  const list = ["example.com"];
  for (const address of ["a@example.com", "a@EXAMPLE.COM", "a@mail.example.com", "a@example.com."]) assert.equal(isBlockedDomain(address, list), true, address);
  for (const address of ["a@notexample.com", "a@example.com.test", "example.com@other.test", "a@example.co"]) assert.equal(isBlockedDomain(address, list), false, address);
  assert.equal(isBlockedDomain("a@example.com", []), false);
  for (const [text, normal] of [[" @Example.COM ", "example.com"], ["example.com.", "example.com"], ["bücher.example", "xn--bcher-kva.example"]]) assert.equal(normalDomain(text), normal, text);
  for (const text of ["example", "a@example.com", "https://example.com", "exa mple.com", "*.example.com", "-a.com", "1.2.3.4"]) assert.equal(normalDomain(text), null, text);
});

test("AC-OPS-102 a test email without an answer is over after 10 minutes, and its failure is said in plain words", () => {
  const asked = new Date("2026-05-04T10:00:00Z");
  assert.equal(testIsOver(asked, new Date("2026-05-04T10:09:59.999Z")), false);
  assert.equal(testIsOver(asked, new Date("2026-05-04T10:10:00Z")), true);
  assert.match(testMeaning("MAIL_EENVELOPE"), /refused the sender address/);
  assert.equal(testMeaning("MAIL_550 secret@example.test"), "The mail service did not accept the test email.");
});

test("AC-OPS-108 while a test of the email settings runs, nobody else replaces it", () => {
  const at = new Date("2026-05-04T10:00:00Z");
  const soon = new Date("2026-05-04T10:09:59.999Z");
  assert.equal(testRuns({ state: "TESTING", at }, soon), true);
  assert.equal(testRuns({ state: "TESTING", at }, new Date("2026-05-04T10:10:00Z")), false, "a test without an answer blocks nobody for longer");
  assert.equal(testRuns({ state: "FAILED", at }, soon), false);
  assert.equal(testRuns(null, soon), false);
});

test("TC-OPS-018 the sender follows the settings and the login stays the server's own", () => {
  const settings = { transport: "smtp", host: "mail.example.test", port: 587, tls: "starttls", user: "u", password: "p", fromName: "Folio", fromAddress: "no-reply@example.test" };
  assert.deepEqual(sentAs(settings, undefined), settings);
  assert.deepEqual(sentAs(settings, defaults.email), settings);
  assert.deepEqual(sentAs(settings, { senderName: "Acme", senderAddress: null }), { ...settings, fromName: "Acme" });
  assert.deepEqual(Object.keys(settingsSchemas.email.shape), ["senderName", "senderAddress", "replyTo"], "nothing of the login can be stored");
});

test("TC-OPS-018 emails stay as they are until a color or a footer is set, and a footer is only ever text", () => {
  const message = mailBody(["Hello", { label: "Open", url: "https://folio.example.test/x" }]);
  assert.deepEqual(branded(message, { accentColor: null, emailFooter: "" }), message);
  const dressed = branded(message, { accentColor: "#7c2d12", emailFooter: "Acme <b>Ltd</b>\nMain Street 1" });
  assert.ok(dressed.html.includes("color:#7c2d12") && !dressed.html.includes("<b>"));
  assert.ok(dressed.html.includes("Acme &lt;b&gt;Ltd&lt;/b&gt;<br>Main Street 1") && dressed.html.endsWith("</body></html>"));
  assert.ok(dressed.text.startsWith(message.text) && dressed.text.endsWith("Acme <b>Ltd</b>\nMain Street 1"));
});

test("AC-OPS-107 the default plan is kept in the settings only once somebody chose another one", () => {
  const values = (defaultPlan) => ({ defaultPlan, trialDays: 14, graceDays: 7 });
  assert.equal(keptDefaultPlan(values("growth"), null, "growth"), null, "the plan file may still change it");
  assert.equal(keptDefaultPlan(values("starter"), null, "growth"), "starter");
  assert.equal(keptDefaultPlan(values("growth"), "starter", "starter"), "growth");
  assert.equal(keptDefaultPlan(values("starter"), "starter", "starter"), "starter");
});

test("AC-OPS-109 every kind of notice has its switch, and every switch a kind", () => {
  assert.deepEqual(Object.keys(noticeSwitch).sort(), [...operatorNoticeKinds].sort());
  assert.deepEqual([...new Set(Object.values(noticeSwitch))].sort(), Object.keys(defaults.notifications).sort());
});

test("TC-OPS-018 the log names what changed, shortens long lists and needs no change to say nothing", () => {
  assert.deepEqual(settingsChanges({ a: 1, b: ["x"] }, { a: 1, b: ["x", "y"] }), ["b"]);
  assert.equal(loggedChange(defaults.security, { ...defaults.security }), null);
  assert.deepEqual(loggedChange(defaults.security, { ...defaults.security, userPasswordLength: 16 }), { before: { userMinimumLength: 12 }, after: { userMinimumLength: 16 } });
  const domains = Array.from({ length: 60 }, (_, index) => `d${index}.example`);
  const { after } = loggedChange(defaults.registration, { ...defaults.registration, blockedDomains: domains });
  assert.deepEqual([after.blockedDomains.length, after.blockedDomains.at(-1)], [51, "and 10 more"]);
  // One domain is exchanged at the end of a long list: the log names both, and not only that there are many.
  const exchanged = loggedChange({ blockedDomains: domains }, { blockedDomains: [...domains.slice(0, -1), "new.example"] });
  assert.deepEqual(exchanged, { before: { blockedDomains: ["d59.example", "and 59 unchanged"] }, after: { blockedDomains: ["new.example", "and 59 unchanged"] } });
});

// --- The console's form -------------------------------------------------------------------------------------------------

const ts = createRequire(import.meta.url)("typescript");
const source = readFileSync(new URL("../../admin/features/settings/form.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const form = await import(`data:text/javascript,${encodeURIComponent(outputText.replaceAll('"@folio/contracts/platform-settings"', `"${import.meta.resolve("@folio/contracts/platform-settings")}"`))}`);

test("TC-OPS-018 what is stored goes through the form and back unchanged", () => {
  const full = { ...defaults, security: { ...defaults.security, allowedNetworks: ["203.0.113.0/24", "2001:db8::/32"] }, registration: { ...defaults.registration, blockedDomains: ["a.example", "b.example"] } };
  for (const section of settingsSections) {
    const fields = form.fieldsOf(full[section]);
    assert.deepEqual(form.read(section, fields, "203.0.113.9"), { values: full[section] }, section);
    assert.equal(form.isDirty(fields, full[section]), false);
    assert.deepEqual(Object.keys(full[section]).filter((name) => form.labelOf(section, name) === name), [], "every field has a label");
  }
});

test("AC-OPS-096 the form marks each field that is wrong, and takes no number that is none", () => {
  const fields = { ...form.fieldsOf(defaults.security), adminSessionHours: "25", userLockAfter: "", userSessionDays: "1e1" };
  assert.deepEqual(Object.keys(form.read("security", fields, null).problems).sort(), ["adminSessionHours", "userLockAfter", "userSessionDays"]);
  assert.deepEqual(form.read("email", { senderName: " ", senderAddress: "", replyTo: "" }, null), { values: defaults.email });
  assert.deepEqual(Object.keys(form.read("branding", { ...form.fieldsOf(defaults.branding), productName: "" }, null).problems), ["productName"]);
});

test("AC-OPS-098 the form refuses a list without the address of its author", () => {
  const fields = { ...form.fieldsOf(defaults.security), allowedNetworks: "203.0.113.0/24\n" };
  assert.match(form.read("security", fields, "198.51.100.4").problems.allowedNetworks, /198\.51\.100\.4/);
  assert.ok(form.read("security", fields, null).problems.allowedNetworks, "an unknown address is in no list");
  assert.deepEqual(form.read("security", fields, "203.0.113.4").values.allowedNetworks, ["203.0.113.0/24"]);
});

test("AC-OPS-100 the question before a sensitive change says what it does", () => {
  const closed = form.effects("registration", defaults.registration, { ...defaults.registration, mode: "INVITATION" });
  assert.ok(closed.some((line) => line.includes("People who are invited can still join")));
  assert.ok(form.effects("email", defaults.email, { ...defaults.email, senderName: "Acme" }).some((line) => line.startsWith("A test email goes to you first")));
  assert.equal(form.effects("registration", defaults.registration, { ...defaults.registration, workspacesPerUser: 5 }).length, 2);
});
