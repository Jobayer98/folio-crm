import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { consentChannels, consentSources, consentStatuses, setConsentInput } from "@folio/contracts/communication";
import { createRoleInput } from "@folio/contracts/tenancy";
import * as stored from "@folio/database/schema/communication";
import { consentStep, takesOver } from "../dist/communication/consent-rules.js";
import { can } from "../dist/tenancy/permissions.js";

const ts = createRequire(import.meta.url)("typescript");
const source = readFileSync(new URL("../../web/features/communication/consent-draft.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { chooseConsent, consentBody, consentOrigin } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);

const kept = (status, version = 1) => ({ status, version });

test("TC-COM-011 AC-COM-029 a change applies to the state the member saw, and asking for the same state changes nothing", () => {
  assert.equal(consentStep(null, "SUBSCRIBED", 0), "CHANGE", "a channel nobody recorded is version 0");
  assert.equal(consentStep(null, "UNKNOWN", 0), "KEEP");
  assert.equal(consentStep(null, "SUBSCRIBED", 1), "CONFLICT");
  assert.equal(consentStep(kept("SUBSCRIBED", 3), "UNSUBSCRIBED", 3), "CHANGE");
  assert.equal(consentStep(kept("SUBSCRIBED", 3), "UNKNOWN", 3), "CHANGE");
  // They unsubscribed after the member opened the page.
  assert.equal(consentStep(kept("UNSUBSCRIBED", 2), "SUBSCRIBED", 1), "CONFLICT");
  assert.equal(consentStep(kept("UNSUBSCRIBED", 1), "SUBSCRIBED", 0), "CONFLICT");
  // The same request sent twice, after the first answer was lost.
  assert.equal(consentStep(kept("UNSUBSCRIBED", 2), "UNSUBSCRIBED", 1), "KEEP");
});

test("TC-COM-011 BR-COM-022 what no member changed, such as an unsubscribe link, always applies", () => {
  assert.equal(consentStep(null, "UNSUBSCRIBED"), "CHANGE");
  assert.equal(consentStep(kept("SUBSCRIBED", 7), "UNSUBSCRIBED"), "CHANGE");
  assert.equal(consentStep(kept("UNSUBSCRIBED", 7), "UNSUBSCRIBED"), "KEEP");
});

test("TC-COM-011 BR-COM-022 between two records of one person a no wins, and any answer wins over none", () => {
  const wins = [];
  for (const other of consentStatuses) for (const own of [undefined, ...consentStatuses]) if (takesOver(other, own)) wins.push(`${other} over ${own ?? "nothing"}`);
  assert.deepEqual(wins.sort(), [
    "SUBSCRIBED over UNKNOWN",
    "SUBSCRIBED over nothing",
    "UNSUBSCRIBED over SUBSCRIBED",
    "UNSUBSCRIBED over UNKNOWN",
    "UNSUBSCRIBED over nothing",
  ]);
});

test("TC-COM-011 AC-COM-029 a change names a channel, a state and the version seen, each channel once", () => {
  const one = { channel: "EMAIL", status: "SUBSCRIBED", expectedVersion: 0 };
  const accepted = (body) => setConsentInput.safeParse(body).success;
  assert.ok(accepted({ changes: [one] }));
  assert.ok(accepted({ changes: [one, { ...one, channel: "WHATSAPP", expectedVersion: 4 }] }));
  for (const body of [
    {},
    null,
    { changes: [] },
    { changes: [{}] },
    { changes: one },
    { changes: [one, { ...one, status: "UNSUBSCRIBED" }] },
    { changes: [{ ...one, channel: "SMS" }] },
    { changes: [{ ...one, channel: "email" }] },
    { changes: [{ ...one, status: "YES" }] },
    { changes: [{ ...one, expectedVersion: -1 }] },
    { changes: [{ ...one, expectedVersion: 1.5 }] },
    { changes: [{ ...one, expectedVersion: 2147483648 }] },
    { changes: [{ channel: "EMAIL", status: "SUBSCRIBED" }] },
    // Where it came from and who made it are the server's to say.
    { changes: [{ ...one, source: "FORM" }] },
    { changes: [one], changedBy: "00000000-0000-4000-8000-000000000001" },
  ]) {
    assert.equal(accepted(body), false, JSON.stringify(body));
  }
});

test("TC-COM-011 the contract and the database know the same channels, states and sources", () => {
  assert.deepEqual([stored.consentChannels, stored.consentStatuses, stored.consentSources], [consentChannels, consentStatuses, consentSources]);
});

test("TC-COM-011 BR-COM-024 every role records consent, a custom role when it is granted", () => {
  for (const role of ["OWNER", "ADMIN", "MANAGER", "REP"]) assert.ok(can({ role }, "consent.write"), role);
  const reader = { role: "CUSTOM", grants: new Map([["contacts.read", "ALL"]]) };
  assert.equal(can(reader, "consent.write"), false);
  assert.ok(can({ role: "CUSTOM", grants: new Map([["consent.write", null]]) }, "consent.write"));
  assert.equal(can({ role: "OWNER", closed: new Map([["conversations", "NOT_INCLUDED"]]) }, "consent.write"), false);
  const role = (scope) => createRoleInput.safeParse({ name: "Calls", grants: [{ permission: "consent.write", scope }] }).success;
  assert.deepEqual([role(null), role("ALL")], [true, false]);
});

const channel = (name, status, version) => ({ channel: name, status, version, source: null, changedBy: null, changedAt: null });

test("TC-COM-013 the dialog sends only what changed, with the version it was chosen against", () => {
  const [email, whatsapp] = [channel("EMAIL", "UNKNOWN", 0), channel("WHATSAPP", "SUBSCRIBED", 2)];
  assert.equal(consentBody({}, [email, whatsapp]), null);
  let draft = chooseConsent({}, whatsapp, "UNSUBSCRIBED");
  assert.deepEqual(consentBody(draft, [email, whatsapp]), { changes: [{ channel: "WHATSAPP", status: "UNSUBSCRIBED", expectedVersion: 2 }] });
  draft = chooseConsent(draft, email, "SUBSCRIBED");
  // A refresh behind the dialog: the version stays the one the member saw.
  const body = consentBody(draft, [channel("EMAIL", "UNSUBSCRIBED", 1), whatsapp]);
  assert.deepEqual(body, { changes: [{ channel: "EMAIL", status: "SUBSCRIBED", expectedVersion: 0 }, { channel: "WHATSAPP", status: "UNSUBSCRIBED", expectedVersion: 2 }] });
  assert.ok(setConsentInput.safeParse(body).success);
  // Back to what it was: nothing to send.
  assert.equal(consentBody(chooseConsent(chooseConsent({}, email, "SUBSCRIBED"), email, "UNKNOWN"), [email]), null);
});

test("TC-COM-013 every source reads as words, with the member when there is one", () => {
  const by = { membershipId: "m", name: "Priya Nair" };
  assert.equal(consentOrigin({ source: "MEMBER", changedBy: by }), "Recorded by Priya Nair");
  assert.equal(consentOrigin({ source: "UNSUBSCRIBE_LINK", changedBy: null }), "Unsubscribe link");
  assert.equal(consentOrigin({ source: "CONVERSION", changedBy: by }), "Converted lead, by Priya Nair");
  for (const name of consentSources) assert.match(consentOrigin({ source: name, changedBy: null }), /^[A-Z][a-z]+( [a-z]+)*$/, name);
});
