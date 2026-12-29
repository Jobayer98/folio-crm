import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFlagEnvironment } from "@folio/config/env";
import { operatorModuleAvailabilities, operatorPlanModules } from "@folio/contracts/operator-console";
import { moduleAvailabilities, moduleKeys } from "@folio/database/schema/platform";
import { checkPlan } from "../dist/billing/plan-rules.js";
import { closedModules, moduleFacts, withRequired } from "../dist/platform/public.js";
import { can, holds, permissionsOf } from "../dist/tenancy/permissions.js";
import { principalCan } from "../dist/tenancy/principal.js";
import { BUILT_MODULES } from "./plan-rows.mjs";

const general = Object.fromEntries(moduleFacts.map(({ key, built }) => [key, built ? "GENERAL" : "PLANNED"]));

// TC-OPS-014 (unit): BR-OPS-029, BR-OPS-030. The steps before the flag, for every module.
test("TC-OPS-014 a module is open only while it and all it requires is available and in the plan", () => {
  assert.deepEqual([...moduleKeys], [...operatorPlanModules], "the console and the database know the same modules");
  assert.deepEqual([...moduleAvailabilities], [...operatorModuleAvailabilities]);
  assert.deepEqual(moduleFacts.filter(({ built }) => built).map(({ key }) => key), BUILT_MODULES);
  assert.deepEqual([...closedModules(general, null)].map(([key]) => key), moduleKeys.filter((key) => !BUILT_MODULES.includes(key)), "without plans everything built is open");
  for (const key of moduleKeys) {
    const needed = withRequired(key);
    assert.ok(needed.includes(key) && new Set(needed).size === needed.length);
    for (const availability of moduleAvailabilities) {
      for (const inPlan of [true, false]) {
        const everything = Object.fromEntries(moduleKeys.map((each) => [each, "GENERAL"]));
        const closed = closedModules({ ...everything, [key]: availability }, inPlan ? moduleKeys : moduleKeys.filter((each) => each !== key));
        const expected = availability === "PLANNED" ? "HIDDEN" : inPlan ? undefined : "NOT_INCLUDED";
        assert.equal(closed.get(key), expected, `${key}, ${availability}, in the plan: ${inPlan}`);
        // What needs it goes with it, for the same reason; nothing else does.
        for (const other of moduleKeys) assert.equal(closed.get(other), withRequired(other).includes(key) ? expected : undefined, `${other} with ${key}`);
      }
    }
  }
  assert.equal(closedModules({ ...general, leads: "PLANNED" }, ["contacts"]).get("lead_capture"), "HIDDEN", "hidden comes before the plan");
  assert.equal(closedModules(general, []).size, moduleKeys.length, "an empty plan opens nothing");
});

test("TC-OPS-014 the role comes last and can only refuse", () => {
  const closed = new Map([["leads", "HIDDEN"], ["sales_operations", "NOT_INCLUDED"]]);
  for (const role of ["OWNER", "ADMIN", "MANAGER", "REP"]) {
    assert.equal(can({ role }, "leads.read"), true);
    assert.equal(can({ role, closed }, "leads.read"), false, role);
    assert.equal(can({ role, closed }, "contacts.read"), true, role);
    assert.equal(can({ role, closed }, "members.read"), true, "what every business has stays");
  }
  assert.equal(can({ role: "REP", closed: new Map() }, "inboxes.manage"), false, "an open module gives no permission");
  assert.equal(permissionsOf({ role: "OWNER", closed }).some((permission) => /^(leads|products|targets)\./.test(permission)), false);
  const custom = { role: "CUSTOM", grants: new Map([["leads.read", "ALL"], ["contacts.read", "ALL"]]), closed };
  assert.deepEqual(permissionsOf(custom), ["contacts.read"]);
  assert.equal(holds(custom, "leads.read"), true, "the role itself stays as it is");
  const rule = { kind: "AUTOMATION", workspaceId: "w", id: "r", ceiling: new Set(["leads.update", "contacts.update"]), visibility: "WORKSPACE", label: "Rule" };
  assert.deepEqual([principalCan(rule, "leads.update"), principalCan({ ...rule, closed }, "leads.update"), principalCan({ ...rule, closed }, "contacts.update")], [true, false, true]);
});

test("TC-OPS-014 a plan is checked against the availability of now", () => {
  const plan = { monthlyMinor: 1000, yearlyMinor: null, trialDays: 14, modules: ["contacts", "leads"], entitlements: { seats: 5 }, addons: [] };
  assert.deepEqual(checkPlan(plan, general), { errors: [], warnings: [] });
  assert.deepEqual(checkPlan(plan, { ...general, leads: "PLANNED" }).errors.map(({ field }) => field), ["modules.leads"]);
  for (const availability of ["BETA", "PREVIEW"]) {
    const { errors, warnings } = checkPlan(plan, { ...general, leads: availability });
    assert.deepEqual([errors, warnings.map(({ field }) => field)], [[], ["modules.leads"]], availability);
  }
});

test("TC-OPS-014 a server says which environment it is", () => {
  assert.equal(readFlagEnvironment({}), "production");
  assert.equal(readFlagEnvironment({ FLAG_ENVIRONMENT: "" }), "production");
  assert.equal(readFlagEnvironment({ FLAG_ENVIRONMENT: "staging" }), "staging");
  for (const value of ["Staging", "test", " staging"]) assert.throws(() => readFlagEnvironment({ FLAG_ENVIRONMENT: value }), /FLAG_ENVIRONMENT/);
});
