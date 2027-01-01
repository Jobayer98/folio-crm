import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarVersionInput, startCalendarConnectionInput } from "@folio/contracts/calendar";
import { CalendarConnections } from "../dist/calendar/connections.js";
import { CalendarConnectionsController } from "../dist/calendar/controller.js";
import { Deliveries, PROVIDER_WEBHOOK_ENDPOINT } from "../dist/integrations/deliveries.js";
import { ConnectionListeners } from "../dist/integrations/listeners.js";
import { returnPath, scopeFits } from "../dist/integrations/oauth.js";
import { capabilityOf } from "../dist/integrations/registry.js";
import { Participants, PublicTargets } from "../dist/platform/public.js";

test("TC-CAL-003 a calendar is only ever linked for oneself", () => {
  assert.equal(scopeFits("CALENDAR", "PERSONAL"), true);
  assert.equal(scopeFits("CALENDAR", "WORKSPACE"), false);
  assert.equal(scopeFits("MAILBOX", "PERSONAL"), true);
  assert.equal(scopeFits("MAILBOX", "WORKSPACE"), true);
  assert.equal(scopeFits("LEAD_SOURCE", "PERSONAL"), false);
  assert.equal(scopeFits("LEAD_SOURCE", "WORKSPACE"), true);
});

test("TC-CAL-003 a calendar's notices go to Calendar", () => {
  assert.deepEqual(["CALENDAR", "MAILBOX", "LEAD_SOURCE", "MESSAGING"].map(capabilityOf), ["calendar", "mailbox", "lead-source", "lead-source"]);
});

test("TC-CAL-003 after the provider the member lands beside their meetings, others where they did before", () => {
  const ok = { connectionId: "c" };
  assert.equal(returnPath("w", "CALENDAR", "PERSONAL", ok), "/w/w/calendar?tab=connected&connected=c");
  assert.equal(returnPath("w", "CALENDAR", "PERSONAL", { error: "OAUTH_DENIED" }), "/w/w/calendar?tab=connected&error=OAUTH_DENIED");
  assert.equal(returnPath("w", "MAILBOX", "PERSONAL", ok), "/w/w/mailbox?connected=c");
  assert.equal(returnPath("w", "MAILBOX", "WORKSPACE", { error: "OAUTH_DENIED" }), "/w/w/settings/inboxes?error=OAUTH_DENIED");
  assert.equal(returnPath("w", "LEAD_SOURCE", "WORKSPACE", ok), "/w/w/settings/integrations/c");
  assert.equal(returnPath("w", undefined, "WORKSPACE", { error: "OAUTH_DENIED" }), "/w/w/settings/integrations?error=OAUTH_DENIED");
});

test("TC-CAL-003 requests with anything missing, malformed or extra are refused", () => {
  assert.ok(startCalendarConnectionInput.safeParse({ provider: "google-calendar" }).success);
  for (const body of [undefined, {}, { provider: "" }, { provider: "Google" }, { provider: "a--b" }, { provider: "a".repeat(51) }, { provider: 1 }, { provider: "google-calendar", membershipId: "x" }]) {
    assert.ok(!startCalendarConnectionInput.safeParse(body).success, JSON.stringify(body));
  }
  assert.ok(calendarVersionInput.safeParse({ expectedVersion: 1 }).success);
  for (const body of [{}, { expectedVersion: 0 }, { expectedVersion: 1.5 }, { expectedVersion: "1" }, { expectedVersion: 1, force: true }]) assert.ok(!calendarVersionInput.safeParse(body).success, JSON.stringify(body));
});

test("TC-CAL-003 the API refuses a malformed calendar ID or body before anything is asked", () => {
  const controller = new CalendarConnectionsController({ disconnect: () => assert.fail("not reached") }, {});
  const req = (connectionId, body) => ({ params: { connectionId }, query: {}, body });
  const id = "0b7f8a52-4a0e-4c0f-9d53-1b2c3d4e5f60";
  for (const bad of [req("x", { expectedVersion: 1 }), req(id, {}), req(id, { expectedVersion: 0 })]) assert.throws(() => controller.disconnect(bad), (error) => error.getStatus() === 400 || error.getStatus() === 404);
});

function connections({ found = {}, enabled = [] } = {}) {
  const participants = new Participants();
  const started = [];
  const service = new CalendarConnections(
    { afterCommit: () => assert.fail("nothing to do after the commit") },
    participants,
    { find: (code) => found[code], enabled: async () => enabled },
    { start: (...args) => started.push(args) },
    {},
    {},
  );
  service.onModuleInit();
  participants.freeze();
  return { service, participants, started };
}

test("TC-CAL-003 only a calendar provider can be linked here, and as the member's own", () => {
  const { service, started } = connections({ found: { gmail: { category: "MAILBOX" }, "google-calendar": { category: "CALENDAR" } } });
  for (const provider of ["gmail", "nobody"]) assert.throws(() => service.start({}, {}, Buffer.alloc(0), { provider }), (error) => error.getStatus() === 400);
  service.start({}, {}, Buffer.alloc(0), { provider: "google-calendar" });
  assert.equal(started.length, 1);
  assert.equal(started[0].at(-1), "PERSONAL");
});

test("TC-CAL-003 a new mailbox or lead source makes no linked calendar", async () => {
  const { participants } = connections();
  const [{ impl }] = participants.list(ConnectionListeners);
  const tx = new Proxy({}, { get: () => assert.fail("nothing is written") });
  const made = { workspaceId: "w", connectionId: "c", provider: "gmail", address: "ana@example.test", ownerMembershipId: "m" };
  await impl.connected(tx, { ...made, category: "MAILBOX" });
  await impl.connected(tx, { ...made, category: "CALENDAR", address: null });
  await impl.connected(tx, { ...made, category: "CALENDAR", ownerMembershipId: null });
});

test("TC-CAL-003 a request without a body proves itself by its headers only where the provider sends none", async () => {
  process.env.TEST_CALENDAR_PUSH_SECRET = "s";
  const participants = new Participants();
  const verify = (_raw, headers) => headers["x-proof"] === "yes";
  const provider = (verifier) => ({ descriptor: { intake: "PER_APP", webhookSecretVar: "TEST_CALENDAR_PUSH_SECRET" }, adapter: { verifier } });
  const known = { bodiless: provider({ bodiless: true, verify }), usual: provider({ verify, validate: (query) => query.validationToken ?? null }) };
  new Deliveries({}, participants, {}, {}, { usable: async (code) => known[code] }, {}).onModuleInit();
  participants.freeze();
  const { impl } = participants.list(PublicTargets).find(({ name }) => name === PROVIDER_WEBHOOK_ENDPOINT);
  const ask = (id, headers, query = {}, raw = Buffer.alloc(0)) => impl.verify({ id }, { headers, query }, raw);
  assert.equal(await ask("bodiless", { "x-proof": "yes" }), true);
  assert.equal(await ask("bodiless", {}), false);
  assert.equal(await ask("bodiless", {}, { validationToken: "x" }), false, "an address check is no way around the proof");
  assert.equal(await ask("usual", { "x-proof": "yes" }), false, "an empty body is only an address check");
  assert.equal(await ask("usual", {}, { validationToken: "x" }), true);
  assert.equal(await ask("usual", { "x-proof": "yes" }, {}, Buffer.from("{}")), true);
  delete process.env.TEST_CALENDAR_PUSH_SECRET;
  assert.equal(await ask("bodiless", { "x-proof": "yes" }), false, "without the server's secret nothing is taken");
});
