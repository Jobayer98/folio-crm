import assert from "node:assert/strict";
import { test } from "node:test";
import { ParticipantRegistryError, Participants, defineKind } from "../dist/platform/participants.js";

const Merge = defineKind("merge", { owner: "customers" });
const Other = defineKind("reassign", { owner: "tenancy" });
const names = (registry, kind) => registry.list(kind).map(({ name }) => name);

// TC-PLT-014 AC-PLT-038: the registry fails start-up for duplicates, cycles and missing participants, and freezes.
test("TC-PLT-014 participants are ordered by `after`, then by registration", () => {
  const registry = new Participants();
  registry.register(Merge, { name: "engagement.activities", impl: 1, after: ["sales.deal-contacts"] });
  registry.register(Merge, { name: "sales.deal-contacts", impl: 2 });
  registry.register(Merge, { name: "leads.links", impl: 3 });
  registry.register(Other, { name: "sales.deal-contacts", impl: 4 }); // same name, another kind: allowed
  registry.expect(Merge, ["sales.deal-contacts", "engagement.activities"]);
  registry.freeze();
  assert.deepEqual(names(registry, Merge), ["sales.deal-contacts", "engagement.activities", "leads.links"]);
  assert.equal(registry.find(Other, "sales.deal-contacts"), 4);
  assert.equal(registry.find(Merge, "nobody"), undefined);
  assert.deepEqual(registry.list(defineKind("import", { owner: "data-transfer" })), []);
});

test("TC-PLT-014 AC-PLT-038 a duplicate participant is refused", () => {
  const registry = new Participants();
  registry.register(Merge, { name: "sales.deal-contacts", impl: 1 });
  assert.throws(() => registry.register(Merge, { name: "sales.deal-contacts", impl: 2 }), ParticipantRegistryError);
});

test("TC-PLT-014 AC-PLT-038 a cycle or an unknown `after` fails start-up", () => {
  const cycle = new Participants();
  cycle.register(Merge, { name: "a", impl: 1, after: ["c"] });
  cycle.register(Merge, { name: "b", impl: 2, after: ["a"] });
  cycle.register(Merge, { name: "c", impl: 3, after: ["b"] });
  assert.throws(() => cycle.freeze(), /Cycle in merge participants/);
  const self = new Participants();
  self.register(Merge, { name: "a", impl: 1, after: ["a"] });
  assert.throws(() => self.freeze(), /Cycle/);
  const unknown = new Participants();
  unknown.register(Merge, { name: "a", impl: 1, after: ["ghost"] });
  assert.throws(() => unknown.freeze(), /unknown participant ghost/);
});

test("TC-PLT-014 AC-PLT-038 a missing expected participant fails start-up", () => {
  const registry = new Participants();
  registry.register(Merge, { name: "sales.deal-contacts", impl: 1 });
  registry.expect(Merge, ["sales.deal-contacts", "engagement.activities"]);
  assert.throws(() => registry.freeze(), /Missing merge participants: engagement.activities/);
  const none = new Participants();
  none.expect(Other, ["tenancy.records"]);
  assert.throws(() => none.freeze(), /Missing reassign participants/);
});

test("TC-PLT-014 AC-PLT-038 registration after start-up throws; reading before start-up throws", () => {
  const registry = new Participants();
  assert.throws(() => registry.list(Merge), /before start-up/);
  registry.onApplicationBootstrap();
  assert.throws(() => registry.register(Merge, { name: "late", impl: 1 }), /after start-up/);
  assert.throws(() => registry.expect(Merge, ["late"]), /after start-up/);
  registry.freeze(); // idempotent
});

test("TC-PLT-014 the real application starts with a valid registry and purges in order", async () => {
  process.env.NODE_ENV ??= "test";
  const { createApp } = await import("../dist/app.js");
  const { PurgeParticipants } = await import("../dist/platform/purges.js");
  const app = await createApp();
  try {
    await app.init();
    const registry = app.get(Participants);
    const purges = names(registry, PurgeParticipants);
    assert.ok(purges.indexOf("platform.outbox-events") < purges.indexOf("platform.processed-events"));
    assert.ok(purges.includes("identity.sessions"));
    assert.throws(() => registry.register(PurgeParticipants, { name: "late.purge", impl: {} }), /after start-up/);
  } finally {
    await app.close();
  }
});
