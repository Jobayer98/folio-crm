import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { PATH_METADATA } from "@nestjs/common/constants.js";
import { moduleKeys } from "@folio/database/schema/platform";
import { sql } from "drizzle-orm";
import { LeadsController } from "../dist/leads/controller.js";
import { Database, Entitlements, FeatureAccess, Participants } from "../dist/platform/public.js";
import { permissionModule } from "../dist/tenancy/permissions.js";
import { declaredPermissions, partOf } from "../dist/tenancy/public.js";
import { startConsole } from "./operator-stack.mjs";
import { BUILT_MODULES, sellPlan, subscribeTo } from "./plan-rows.mjs";
import { client } from "./stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const REASON = "Agreed in the release meeting";
const BASIC = ["contacts", "leads", "deals", "activities"];

// TC-OPS-014: modules, flags and the one decision, against the real API and database.
test("TC-OPS-014 modules, feature flags and who can use a feature", async (t) => {
  process.env.BILLING_ENABLED = "true";
  t.after(() => {
    delete process.env.BILLING_ENABLED;
  });
  const stack = await startConsole(t, "folio_operator_features_test", {
    beforeApp: async ({ admin }) => {
      await sellPlan(admin, { code: "all", name: "Everything", price: 4900, isDefault: true, entitlements: { seats: 50, storage_bytes: 1000, automation_rules: 5, automation_runs_hour: 10, automation_history_days: 30, api_keys: 5 } });
      await sellPlan(admin, { code: "basic", name: "Basic", price: 900, entitlements: { seats: 5 }, modules: BASIC });
    },
  });
  const { app, admin, appRole, count, operator, entries, user, workspace, redisCommand } = stack;
  const crm = await client(await app.getUrl());
  const access = app.get(FeatureAccess);
  const manager = await operator("Operations Admin", "Mona Manager");
  const viewer = await operator("Read-only Admin");
  const olga = await user("Olga Owner");
  const rae = await user("Rae Rep");

  let calls = 0;
  const send = async (who, method, template, path = template, body) => {
    calls += 1;
    if (calls % 20 === 0) await redisCommand("FLUSHALL");
    return who.call(method, template, { path, body });
  };
  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error;
  };
  const getModule = async (key) => good(await send(viewer, "GET", "modules/{moduleKey}", `modules/${key}`));
  const setModule = async (key, availability, more = {}, who = manager) =>
    send(who, "POST", "modules/{moduleKey}/availability", `modules/${key}/availability`, { version: more.version ?? (await getModule(key)).version, availability, reason: REASON, ...more });
  const getFlag = async (id) => good(await send(viewer, "GET", "flags/{flagId}", `flags/${id}`));
  const createFlag = (fields = {}, who = manager) => send(who, "POST", "flags", "flags", { key: `flag_${randomUUID().slice(0, 8)}`, name: "New board", module: "leads", description: "Shows the new board", ...fields });
  const post = async (id, template, path, body, who = manager) =>
    send(who, "POST", `flags/{flagId}/${template}`, `flags/${id}/${path}`, { version: body.version ?? (await getFlag(id)).version, reason: REASON, ...body });
  const change = {
    GLOBAL: (id, { enabled, ...more }) => post(id, "global", "global", { enabled, ...more }),
    ENVIRONMENT: (id, { environment, enabled, ...more }) => post(id, "environments/{environment}", `environments/${environment}`, { enabled, ...more }),
    ROLLOUT: (id, { environment, rollout, ...more }) => post(id, "environments/{environment}/rollout", `environments/${environment}/rollout`, { rollout, ...more }),
    ADD_TARGET: (id, { businessId, included, ...more }) => post(id, "targets", "targets", { businessId, included, ...more }),
    REMOVE_TARGET: (id, { businessId, ...more }) => post(id, "targets/{businessId}/remove", `targets/${businessId}/remove`, more),
  };
  const preview = async (id, body) => good(await send(viewer, "POST", "flags/{flagId}/preview", `flags/${id}/preview`, body));
  const verdict = async (id, businessId, environment = "production") => good(await send(viewer, "GET", "flags/{flagId}/businesses/{businessId}", `flags/${id}/businesses/${businessId}?environment=${environment}`));
  const at = (template, id, more = {}) => template.replace("{workspaceId}", id).replace(/\{(\w+)\}/g, (_, name) => more[name] ?? randomUUID());
  const ask = (who, method, template, id, more = {}) => crm(method, template, { as: who, path: at(template, id, more.at) + (more.query ?? ""), body: more.body });
  const me = async (id, who = olga) => good(await ask(who, "GET", `${W}/me`, id));
  const lead = (id, who = olga) => ask(who, "POST", `${W}/leads`, id, { body: { firstName: "Lena", lastName: "Lead", email: `${randomUUID().slice(0, 8)}@example.test` } });

  /** A business on a plan, with an Owner and a Rep. */
  const business = async (name, plan = "all") => {
    const { id, memberships } = await workspace(name, [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
    await subscribeTo(admin, id, plan, "ACTIVE", { seats: 5, period: new Date(Date.now() + 9 * 86_400_000) });
    return { id, memberships };
  };
  const north = await business("Northwind");
  const small = await business("Smallville", "basic");

  await t.test("BR-OPS-029 every workspace route belongs to a module or is named here as open to every business", () => {
    const core = new Set();
    const mapped = new Set();
    for (const { controllers } of app.container.getModules().values()) {
      for (const { metatype } of controllers.values()) {
        const base = Reflect.getMetadata(PATH_METADATA, metatype) ?? "";
        for (const name of Object.getOwnPropertyNames(metatype.prototype).filter((name) => name !== "constructor")) {
          const handler = metatype.prototype[name];
          const path = typeof handler === "function" ? Reflect.getMetadata(PATH_METADATA, handler) : undefined;
          if (typeof path !== "string" || !`${base}/${path}`.includes(":workspaceId")) continue;
          const permissions = declaredPermissions(handler);
          const belongs = partOf(metatype, handler) !== undefined || (permissions.length > 0 && permissions.every((permission) => permissionModule(permission)));
          (belongs ? mapped : core).add(belongs ? `${metatype.name}.${name}` : metatype.name);
        }
      }
    }
    assert.ok(mapped.size > 120, `${mapped.size} routes belong to a module`);
    assert.deepEqual([...core].sort(), [
      "AuditController", "BillingController", "CustomFieldsController", "DepartmentsController", "ExportsController", "IntegrationsController", "InvitationsController", "MemberAccessController", "MemberAnnouncementsController", "MemberSupportController", "NotificationsController", "OptionSetsController",
      "ReassignmentsController", "RolesController", "SharesController", "SignalsController", "TagsController", "TeamsController", "TenancyController",
    ]);
  });

  await t.test("AC-OPS-067 a feature is open only when availability, flag, plan and role all allow it", async () => {
    const flag = good(await createFlag({ key: "lead_board", name: "Lead board" }), 201);
    const handler = LeadsController.prototype.create;
    // No feature of this release is behind a flag, so an existing route stands in for one.
    Reflect.defineMetadata("folio:part-of", { module: "lead_capture", flag: "lead_board" }, handler);
    try {
      const outsider = await user("Otto Other");
      for (const availability of ["GENERAL", "BETA", "PREVIEW", "PLANNED"]) {
        if (availability !== "GENERAL") good(await setModule("lead_capture", availability));
        for (const on of [false, true]) {
          if ((await getFlag(flag.id)).production.enabled !== on) good(await change.ENVIRONMENT(flag.id, { environment: "production", enabled: on }));
          if ((await getFlag(flag.id)).production.rollout !== 100) good(await change.ROLLOUT(flag.id, { environment: "production", rollout: 100 }));
          for (const place of [north, small]) {
            const res = await lead(place.id);
            const expected = availability === "PLANNED" ? [404, "NOT_FOUND"] : place === small ? [402, "MODULE_NOT_INCLUDED"] : on ? [201, undefined] : [404, "NOT_FOUND"];
            assert.deepEqual([res.status, res.body?.error?.code], expected, `${availability}, flag ${on}, ${place === small ? "basic" : "all"}`);
          }
          assert.equal((await lead(north.id, outsider)).status, 404, "never for someone else");
        }
      }
      good(await setModule("lead_capture", "GENERAL"));
      assert.deepEqual((await me(north.id)).features, ["lead_board"]);
      // The last step: a role without the permission is refused although everything else is open.
      refused(await ask(rae, "POST", `${W}/automation-rules/dry-run`, north.id, { body: {} }), 403, "FORBIDDEN");
      refused(await ask(rae, "POST", `${W}/automation-rules/dry-run`, small.id, { body: {} }), 402, "MODULE_NOT_INCLUDED");
    } finally {
      Reflect.deleteMetadata("folio:part-of", handler);
    }
  });

  await t.test("AC-OPS-067 the plan decides in the API and in what the pages are told", async () => {
    const [full, basic] = [await me(north.id), await me(small.id)];
    assert.deepEqual(full.modules, BUILT_MODULES);
    assert.deepEqual(basic.modules, BASIC);
    assert.equal(basic.permissions.some((permission) => /^(conversations|automation|products|targets|data\.import|customization)/.test(permission)), false);
    assert.ok(basic.permissions.includes("leads.create") && basic.permissions.includes("members.role.update"));
    for (const [method, template] of [
      ["GET", `${W}/conversations`], ["GET", `${W}/products`], ["GET", `${W}/reports/dashboard`], ["GET", `${W}/automation-rules`], ["GET", `${W}/imports`], ["GET", `${W}/api-keys`], ["GET", `${W}/capture-forms`],
      ["GET", `${W}/files/usage`], ["GET", `${W}/saved-views`], ["GET", `${W}/targets`], ["GET", `${W}/settings/quotes`], ["POST", `${W}/tags`],
    ]) {
      refused(await ask(olga, method, template, small.id, method === "POST" ? { body: { name: "Hot", color: "RED" } } : {}), 402, "MODULE_NOT_INCLUDED");
    }
    for (const template of [`${W}/leads`, `${W}/custom-fields`, `${W}/option-sets`, `${W}/tags`, `${W}/audit`, `${W}/roles`, `${W}/exports`]) good(await ask(olga, "GET", template, small.id, template.endsWith("/custom-fields") ? { query: "?entity=LEAD" } : {}));
  });

  await t.test("AC-OPS-068 a planned module disappears for businesses, its data stays, and no plan can be published with it", async () => {
    good(await lead(north.id), 201);
    const before = await count("select count(*) from leads where workspace_id = $1", [north.id]);
    const { businesses } = await getModule("leads");
    assert.equal(businesses, 2);
    const done = good(await setModule("leads", "PLANNED"));
    assert.deepEqual([done.availability, done.businesses, done.version], ["PLANNED", 0, 1]);
    refused(await ask(olga, "GET", `${W}/leads`, north.id), 404, "NOT_FOUND");
    refused(await lead(north.id), 404, "NOT_FOUND");
    // What needs leads goes too; contacts do not.
    refused(await ask(olga, "GET", `${W}/reports/dashboard`, north.id), 404, "NOT_FOUND");
    good(await ask(olga, "GET", `${W}/contacts`, north.id));
    const told = await me(north.id);
    assert.deepEqual(told.modules, ["contacts", "deals", "activities", "customization", "imports", "files", "conversations", "sales_operations", "api", "calendar", "marketing", "support"]);
    assert.equal(told.permissions.some((permission) => permission.startsWith("leads.")), false);
    const found = await ask(olga, "POST", `${W}/search`, north.id, { body: { q: "Lena" } });
    assert.equal(JSON.stringify(good(found)).includes("Lena"), false, "search does not show it either");
    assert.equal(await count("select count(*) from leads where workspace_id = $1", [north.id]), before);
    // Selling it stops with the next version.
    const planner = await operator("Billing Admin");
    const issues = good(await send(planner, "POST", "plans-check", "plans-check", { monthlyMinor: 100, yearlyMinor: null, trialDays: 0, modules: ["contacts", "leads"], entitlements: { seats: 1 } }));
    assert.deepEqual(issues.errors.map(({ field }) => field), ["modules.leads"]);
    const draft = { name: "Leads only", description: "For lead people", note: "First version of it", monthlyMinor: 100, yearlyMinor: null, trialDays: 0, modules: ["contacts", "leads"], entitlements: { seats: 1 } };
    const plan = good(await send(planner, "POST", "plans", "plans", draft), 201);
    refused(await send(planner, "POST", "plans/{planCode}/publish", `plans/${plan.code}/publish`, { version: plan.version, confirmName: "Leads only" }), 409, "PLAN_NOT_PUBLISHABLE");
    good(await setModule("leads", "GENERAL"));
    assert.equal(good(await ask(olga, "GET", `${W}/leads`, north.id)).length, before);
    assert.deepEqual((await me(north.id)).modules, BUILT_MODULES);
  });

  await t.test("BR-OPS-029 background work of a closed module waits, and visitors find nothing", async () => {
    const entitlements = app.get(Entitlements);
    const held = (id, module) => entitlements.isHeld(id, undefined, module);
    assert.deepEqual([await held(north.id, "automation"), await held(small.id, "automation"), await held(small.id)], [false, true, false]);
    assert.deepEqual([...(await entitlements.heldAmong([north.id, small.id], "conversations"))], [small.id]);
    const base = await app.getUrl();
    const made = await crm("POST", `${W}/api-keys`, { as: olga, path: at(`${W}/api-keys`, north.id), headers: { "Idempotency-Key": randomUUID() }, body: { name: "Shop", ceiling: ["contacts.read"], visibility: "WORKSPACE", expiresInDays: 30 } });
    const { secret } = good(made, 201);
    const api = () => fetch(`${base}/public/api/v1/contacts`, { headers: { Authorization: `Bearer ${secret}` } });
    assert.equal((await api()).status, 200);
    good(await setModule("api", "PLANNED"));
    assert.equal((await api()).status, 403, "a key stops with its module");
    good(await setModule("api", "GENERAL"));
    assert.equal((await api()).status, 200);
  });

  await t.test("BR-OPS-030 only a built module changes, with a reason, from the version that was seen", async () => {
    const listed = good(await send(viewer, "GET", "modules"));
    assert.deepEqual(listed.map(({ key }) => key), [...moduleKeys]);
    const contacts = listed.find(({ key }) => key === "contacts");
    assert.deepEqual([contacts.businesses, contacts.plans.map(({ code }) => code), contacts.requires, contacts.built], [2, ["basic", "all"], [], true]);
    assert.deepEqual([listed.find(({ key }) => key === "files").businesses, listed.find(({ key }) => key === "whatsapp").availability], [1, "PLANNED"]);
    refused(await setModule("whatsapp", "BETA"), 409, "MODULE_NOT_BUILT");
    refused(await setModule("files", "GENERAL"), 409, "NOTHING_CHANGED");
    refused(await setModule("files", "BETA", { version: 7 }), 409, "VERSION_CONFLICT");
    refused(await setModule("files", "BETA", {}, viewer), 403, "OPERATOR_FORBIDDEN");
    for (const body of [{ reason: "short" }, { reason: undefined }, { availability: "GONE" }, { version: -1 }]) {
      const res = await manager.call("POST", "modules/{moduleKey}/availability", { path: "modules/files/availability", body: { version: 0, availability: "BETA", reason: REASON, ...body } });
      refused(res, 400, "INVALID_INPUT");
    }
    assert.equal((await viewer.call("GET", "modules/{moduleKey}", { path: "modules/nothing", contract: false })).status, 404);
    const both = await Promise.all([setModule("files", "BETA", { version: 0 }), setModule("files", "PREVIEW", { version: 0 })]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409], "one of two changes at the same moment wins");
    const { availability, version, history } = await getModule("files");
    assert.equal(version, 1);
    assert.deepEqual(history.map(({ action, reason, before, after, operatorName }) => [action, reason, before, after, operatorName]), [["module.set-availability", REASON, { availability: "GENERAL" }, { availability }, "Mona Manager"]]);
    assert.equal((await me(north.id)).modules.includes("files"), true, "beta and preview are open");
    good(await setModule("files", "GENERAL"));
  });

  /** Enough businesses to measure a share. They are on the default plan, because none of them has a subscription. */
  // Fixed IDs: a business's place depends on its ID, and with random ones a fair split misses the limits below once in 650 runs.
  const { rows: crowd } = await admin.query("insert into workspaces (id, name, currency, timezone, created_by_user_id) select overlay(overlay(md5('crowd ' || n) placing '4' from 13) placing '8' from 17)::uuid, 'Crowd ' || n, 'EUR', 'UTC', $1 from generate_series(1, 400) n returning id", [olga.id]);
  const everyone = [north.id, small.id, ...crowd.map(({ id }) => id)];
  /** Who has the flag according to the code that decides it in the CRM, not to the console's count. */
  const having = async (key) => {
    const found = new Set();
    const waiting = [...everyone];
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let id = waiting.pop(); id; id = waiting.pop()) if (await access.isOn(id, key)) found.add(id);
    }));
    return found;
  };

  await t.test("AC-OPS-069 raising the rollout takes the feature from nobody, and the share is close to the percentage", async () => {
    const flag = good(await createFlag({ key: "slow_release", name: "Slow release" }), 201);
    assert.deepEqual([flag.enabled, flag.production, flag.staging, flag.reach.production], [true, { enabled: false, rollout: 0 }, { enabled: false, rollout: 0 }, 0], "off everywhere at first");
    good(await change.ENVIRONMENT(flag.id, { environment: "production", enabled: true }));
    let before = await having("slow_release");
    assert.equal(before.size, 0, "0 % is nobody");
    for (const rollout of [5, 25, 50, 75, 100]) {
      const now = good(await change.ROLLOUT(flag.id, { environment: "production", rollout }));
      const after = await having("slow_release");
      assert.ok([...before].every((id) => after.has(id)), `${rollout} % keeps everyone`);
      assert.ok(Math.abs((after.size / everyone.length) * 100 - rollout) < 8, `${after.size} of ${everyone.length} at ${rollout} %`);
      assert.equal(now.reach.production, after.size, "the console counts what the CRM decides");
      before = after;
    }
    assert.equal(before.size, everyone.length);
    // The same business has another place in another flag, so it is not always the same ones that go first.
    const other = good(await createFlag({ key: "other_release" }), 201);
    const places = async (id) => Promise.all(crowd.slice(0, 12).map(async (each) => (await verdict(id, each.id)).place));
    const first = await places(flag.id);
    assert.deepEqual(await places(flag.id), first, "always the same place");
    assert.notDeepEqual(await places(other.id), first);
  });

  await t.test("AC-OPS-070 the global switch is off for everyone at once, and on restores the earlier rules", async () => {
    const flag = good(await createFlag({ key: "kill_me", name: "Kill me" }), 201);
    good(await change.ENVIRONMENT(flag.id, { environment: "production", enabled: true }));
    good(await change.ROLLOUT(flag.id, { environment: "production", rollout: 50 }));
    good(await change.ADD_TARGET(flag.id, { businessId: north.id, included: true }));
    good(await change.ADD_TARGET(flag.id, { businessId: small.id, included: false }));
    const before = await having("kill_me");
    assert.deepEqual([before.has(north.id), before.has(small.id)], [true, false]);
    const off = good(await change.GLOBAL(flag.id, { enabled: false }));
    assert.deepEqual([off.enabled, off.reach.production, off.production, off.targetList.length], [false, 0, { enabled: true, rollout: 50 }, 2]);
    assert.equal((await having("kill_me")).size, 0, "also not for the one that is always on, and with the next request");
    assert.equal((await verdict(flag.id, north.id)).verdict, "STOPPED");
    good(await change.GLOBAL(flag.id, { enabled: true }));
    assert.deepEqual(await having("kill_me"), before);
  });

  await t.test("AC-OPS-071 the preview says what happens, and the history says why", async () => {
    const flag = good(await createFlag({ key: "measured", name: "Measured", module: "files" }), 201);
    const steps = [
      { kind: "ENVIRONMENT", environment: "production", enabled: true }, { kind: "ENVIRONMENT", environment: "staging", enabled: true },
      { kind: "ROLLOUT", environment: "production", rollout: 40 }, { kind: "ROLLOUT", environment: "staging", rollout: 100 },
      { kind: "ADD_TARGET", businessId: north.id, included: true }, { kind: "ADD_TARGET", businessId: crowd[0].id, included: false }, { kind: "ADD_TARGET", businessId: small.id, included: true },
      { kind: "ROLLOUT", environment: "production", rollout: 15 }, { kind: "REMOVE_TARGET", businessId: north.id }, { kind: "REMOVE_TARGET", businessId: crowd[0].id },
      { kind: "GLOBAL", enabled: false }, { kind: "GLOBAL", enabled: true }, { kind: "ENVIRONMENT", environment: "production", enabled: false },
    ];
    for (const { kind, ...fields } of steps) {
      const before = await having("measured");
      const said = await preview(flag.id, { kind, ...fields });
      const done = good(await change[kind](flag.id, fields));
      const after = await having("measured");
      const real = { before: before.size, after: after.size, gain: [...after].filter((id) => !before.has(id)).length, lose: [...before].filter((id) => !after.has(id)).length };
      assert.deepEqual(said.production, real, `${kind} ${JSON.stringify(fields)}`);
      assert.deepEqual([done.reach.production, done.reach.staging], [said.production.after, said.staging.after]);
      assert.deepEqual([said.active, said.eligible], [everyone.length, everyone.length - 1], "the plan of one of them has no files");
    }
    assert.equal((await having("measured")).has(small.id), false, "always on gives nothing that the plan lacks");
    const { history } = await getFlag(flag.id);
    assert.equal(history.length, steps.length + 1);
    assert.deepEqual(history.at(-1).action, "flag.create");
    assert.ok(history.slice(0, -1).every(({ reason, operatorName }) => reason === REASON && operatorName === "Mona Manager"));
    assert.deepEqual(history.find(({ action }) => action === "flag.remove-target").businessName, "Crowd 1");
    assert.equal((await entries("action like 'flag.%' and resource_id = $1 and result = 'SUCCESS'", [flag.id])).length, steps.length + 1);
  });

  await t.test("AC-OPS-071 the key can never change, and wrong input changes nothing", async () => {
    const flag = good(await createFlag({ key: "fixed_key" }), 201);
    refused(await createFlag({ key: "fixed_key" }), 409, "DUPLICATE_KEY");
    await assert.rejects(appRole.query("update feature_flags set enabled = true"), /permission denied/);
    await assert.rejects(appRole.query("delete from platform_modules"), /permission denied/);
    for (const key of ["ab", "Abc", "1abc", "a-b-c", "a".repeat(41), "", "a b c", "abcé"]) refused(await createFlag({ key }), 400, "INVALID_INPUT");
    good(await createFlag({ key: "a".repeat(40), name: "n".repeat(60), description: "d".repeat(160) }), 201);
    for (const fields of [{ name: "" }, { name: "n".repeat(61) }, { description: "d".repeat(161) }, { description: "" }, { module: "nothing" }, { enabled: true }]) refused(await createFlag(fields), 400, "INVALID_INPUT");
    const invalid = async (kind, body) => refused(await change[kind](flag.id, body), 400, "INVALID_INPUT");
    for (const rollout of [-5, 3, 101, 105, 50.5, "50", null]) await invalid("ROLLOUT", { environment: "production", rollout });
    await invalid("GLOBAL", { enabled: "no" });
    await invalid("GLOBAL", { enabled: false, reason: "too short" });
    await invalid("GLOBAL", { enabled: false, reason: undefined });
    await invalid("ADD_TARGET", { businessId: "north", included: true });
    await invalid("ADD_TARGET", { businessId: north.id, included: null });
    assert.equal((await manager.call("POST", "flags/{flagId}/environments/{environment}", { path: `flags/${flag.id}/environments/test`, body: { version: 1, enabled: true, reason: REASON }, contract: false })).status, 404);
    refused(await change.GLOBAL(flag.id, { enabled: true }), 409, "NOTHING_CHANGED");
    refused(await change.ROLLOUT(flag.id, { environment: "production", rollout: 0 }), 409, "NOTHING_CHANGED");
    refused(await change.ADD_TARGET(flag.id, { businessId: randomUUID(), included: true }), 409, "BUSINESS_NOT_FOUND");
    refused(await change.REMOVE_TARGET(flag.id, { businessId: north.id }), 404, "NOT_FOUND");
    refused(await post(flag.id, "global", "global", { enabled: false }, viewer), 403, "OPERATOR_FORBIDDEN");
    refused(await createFlag({}, viewer), 403, "OPERATOR_FORBIDDEN");
    const plain = await operator("Security Admin");
    refused(await send(plain, "GET", "flags"), 403, "OPERATOR_FORBIDDEN");
    assert.deepEqual([(await getFlag(flag.id)).version, (await getFlag(flag.id)).updatedAt], [1, flag.updatedAt]);
    const race = await Promise.all([change.GLOBAL(flag.id, { enabled: false, version: 1 }), change.ROLLOUT(flag.id, { environment: "production", rollout: 10, version: 1 })]);
    assert.deepEqual(race.map(({ status }) => status).sort(), [200, 409]);
    good(await change.ADD_TARGET(flag.id, { businessId: north.id, included: true }));
    refused(await change.ADD_TARGET(flag.id, { businessId: north.id, included: false }), 409, "ALREADY_TARGETED");
    await admin.query("insert into feature_flag_targets (flag_id, workspace_id, included) select $1, id, true from workspaces where name like 'Crowd %' order by name limit 199", [flag.id]);
    const spare = (await admin.query("select id from workspaces where id not in (select workspace_id from feature_flag_targets where flag_id = $1) limit 1", [flag.id])).rows[0].id;
    refused(await change.ADD_TARGET(flag.id, { businessId: spare, included: true }), 409, "TOO_MANY_TARGETS");
  });

  await t.test("the list filters and sorts, and a business is told why", async () => {
    const list = async (query) => {
      const res = await send(viewer, "GET", "flags", `flags${query}`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body;
    };
    assert.deepEqual((await list("?search=measur")).data.map(({ key }) => key), ["measured"]);
    assert.deepEqual((await list("?module=files,imports")).data.map(({ key }) => key), ["measured"]);
    assert.ok((await list("?state=ON")).data.every(({ enabled, production }) => enabled && production.enabled));
    assert.ok((await list("?state=OFF,STOPPED&sort=name")).total > 0);
    for (const sort of ["name", "-name", "module", "-module", "state", "-state", "targets", "-targets", "updated", "-updated"]) assert.ok((await list(`?sort=${sort}&limit=2`)).data.length === 2, sort);
    for (const query of ["?state=NOPE", "?module=nope", "?sort=key", "?limit=0", "?other=1"]) refused(await send(viewer, "GET", "flags", `flags${query}`), 400, "INVALID_INPUT");

    const flag = good(await createFlag({ key: "explained", module: "files" }), 201);
    const says = async (id, environment) => (await verdict(flag.id, id, environment)).verdict;
    assert.equal(await says(north.id), "ENVIRONMENT_OFF");
    good(await change.ENVIRONMENT(flag.id, { environment: "production", enabled: true }));
    assert.deepEqual([await says(north.id), await says(north.id, "staging")], ["OUTSIDE_ROLLOUT", "ENVIRONMENT_OFF"]);
    good(await change.ROLLOUT(flag.id, { environment: "production", rollout: 100 }));
    assert.deepEqual([await says(north.id), await says(small.id)], ["IN_ROLLOUT", "NOT_IN_PLAN"]);
    good(await change.ADD_TARGET(flag.id, { businessId: north.id, included: false }));
    assert.equal(await says(north.id), "EXCLUDED");
    good(await change.REMOVE_TARGET(flag.id, { businessId: north.id }));
    good(await change.ADD_TARGET(flag.id, { businessId: north.id, included: true }));
    assert.deepEqual(await verdict(flag.id, north.id).then(({ on, verdict: why, name }) => [on, why, name]), [true, "INCLUDED", "Northwind"]);
    good(await setModule("contacts", "PLANNED"));
    assert.equal(await says(north.id), "MODULE_HIDDEN");
    good(await setModule("contacts", "GENERAL"));
    await admin.query("update workspaces set suspended_at = now(), suspension_category = 'OTHER', suspension_note = 'Test of a flag', suspended_by = $2 where id = $1", [north.id, manager.id]);
    assert.equal(await says(north.id), "BUSINESS_CLOSED");
    await admin.query("update workspaces set suspended_at = null, suspension_category = null, suspension_note = null, suspended_by = null where id = $1", [north.id]);
    refused(await send(viewer, "GET", "flags/{flagId}/businesses/{businessId}", `flags/${flag.id}/businesses/${randomUUID()}`), 404, "NOT_FOUND");
  });

  await t.test("AC-OPS-072 a flag that cannot be read is off, and the CRM keeps working", async () => {
    assert.ok((await me(north.id)).features.includes("explained"));
    assert.equal(await access.isOn(north.id, "no_such_flag"), false);
    await admin.query("alter table feature_flags rename to feature_flags_away");
    try {
      const told = await me(north.id);
      assert.deepEqual([told.features, told.modules], [[], BUILT_MODULES]);
      assert.equal(await access.isOn(north.id, "explained"), false);
      good(await ask(olga, "GET", `${W}/contacts`, north.id));
      good(await lead(north.id), 201);
      // Also inside a unit of work that goes on and is committed.
      await app.get(Database).run({ workspaceId: north.id }, async (tx) => {
        assert.equal(await access.isOn(north.id, "explained", tx), false);
        await tx.execute(sql`select 1`);
      });
    } finally {
      await admin.query("alter table feature_flags_away rename to feature_flags");
    }
    assert.ok((await me(north.id)).features.includes("explained"));
  });

  await t.test("staging follows its own column, and a business sees only its own rules", async () => {
    const flag = good(await createFlag({ key: "staged" }), 201);
    good(await change.ENVIRONMENT(flag.id, { environment: "staging", enabled: true }));
    good(await change.ROLLOUT(flag.id, { environment: "staging", rollout: 100 }));
    assert.equal(await access.isOn(north.id, "staged"), false);
    process.env.FLAG_ENVIRONMENT = "staging";
    try {
      const there = new FeatureAccess(app.get(Database), app.get(Participants));
      assert.equal(await there.isOn(north.id, "staged"), true);
      assert.equal((await getFlag(flag.id)).environment, "staging");
    } finally {
      delete process.env.FLAG_ENVIRONMENT;
    }
    // Row security: the CRM's role sees the rules of the workspace it works in and no other.
    const visible = async (id) => app.get(Database).run({ workspaceId: id }, async (tx) => (await tx.execute(sql`select distinct workspace_id from feature_flag_targets`)).rows.map((row) => row.workspace_id));
    assert.deepEqual([await visible(north.id), await visible(small.id)], [[north.id], [small.id]]);
  });
});
