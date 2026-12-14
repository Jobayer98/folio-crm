// Run: node --test design/mockups/sidebar/tests/navigation.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInThisContext } from "node:vm";

for (const file of ["ui/icons", "config/navigation.groups", "config/navigation.registry", "mocks/context.mock", "mocks/stress.mock", "core/navigation.tree", "core/navigation.validator", "core/navigation.resolver", "core/navigation.search"]) {
  runInThisContext(readFileSync(new URL(`../js/${file}.js`, import.meta.url), "utf8"), { filename: `${file}.js` });
}
const { registry, groups, createActions, mocks, stress, icons, validator, resolver, search, tree } = globalThis.FolioNav;

function resolveAs(roleKey, { workspace = "folio", plan, flags, overrides, prefs, permissions } = {}) {
  const ws = mocks.WORKSPACES[workspace];
  const context = resolver.createContext({
    workspace: ws,
    plan: mocks.PLANS[plan || ws.plan],
    role: { key: roleKey, ...mocks.ROLES[roleKey] },
    permissions,
    flags: { ...ws.flags, ...flags },
    roleAdjustments: ws.roleAdjustments,
  });
  return resolver.resolve({ registry, groups, context, overrides: overrides ?? ws.overrides, prefs });
}
const ids = (model) => new Set(model.visible.keys());
const groupIds = (model) => model.groups.map((g) => g.id);
const labelOf = (model, id) => model.visible.get(id)?.label;

test("the registry is valid, including the 90-item stress set", () => {
  assert.deepEqual(validator.validateRegistry(registry, groups, icons.has), []);
  assert.deepEqual(validator.validateRegistry([...registry, ...stress.registry], [...groups, ...stress.groups], icons.has), []);
  assert.ok(registry.length + stress.registry.length > 100);
  for (const action of createActions) assert.ok(icons.has(action.icon), action.id);
});

test("the validator reports broken configuration", () => {
  const bad = [
    { id: "a", groupId: "overview", type: "link", icon: "nope" },
    { id: "a", groupId: "missing", type: "link", path: "/x" },
    { id: "b", groupId: "overview", type: "link", path: "/x", parentId: "ghost" },
    { id: "c", groupId: "overview", type: "submenu", parentId: "d" },
    { id: "d", groupId: "overview", type: "submenu", parentId: "c" },
  ];
  const errors = validator.validateRegistry(bad, groups, icons.has).join("\n");
  for (const expected of ["duplicate id: a", "duplicate path: /x", "unknown group", "icon not allowlisted", "missing parent", "parent cycle", "needs a path"]) {
    assert.match(errors, new RegExp(expected));
  }
});

test("an administrator sees every entitled module", () => {
  const model = resolveAs("admin");
  assert.deepEqual(groupIds(model), ["overview", "crm", "communication", "marketing", "automation", "analytics"]);
  for (const id of ["ai-agents", "site-pages", "journeys", "report-forecast", "settings-navigation"]) assert.ok(ids(model).has(id), id);
  assert.ok(!ids(model).has("settings-billing"), "billing.view is not an administrator permission here");
});

test("a sales representative sees only what their permissions allow", () => {
  const model = resolveAs("salesRep");
  assert.deepEqual(groupIds(model), ["overview", "crm", "communication"]);
  assert.ok(ids(model).has("deals"));
  for (const id of ["pipelines", "conversations", "email-templates", "settings-members", "integrations"]) assert.ok(!ids(model).has(id), id);
  // Settings and Help stay, because personal preferences need no permission.
  assert.deepEqual(model.footer.map((n) => n.id), ["settings", "help"]);
});

test("visibility follows permissions, not the role's name", () => {
  const model = resolveAs("salesRep", { permissions: ["campaigns.view"] });
  assert.ok(ids(model).has("campaigns-all"));
  assert.ok(!ids(model).has("deals"));
});

test("the Starter plan excludes premium modules even when a workspace installed them", () => {
  const model = resolveAs("owner", { plan: "starter" });
  assert.deepEqual(groupIds(model), ["overview", "crm", "communication"]);
  assert.equal(model.excluded.get("campaigns").stage, "plan");
  assert.equal(model.excluded.get("campaigns-all").stage, "plan");
});

test("disabling a feature flag removes its navigation and nothing else", () => {
  const on = ids(resolveAs("admin"));
  const off = ids(resolveAs("admin", { flags: { aiAgents: false, websiteBuilder: false } }));
  assert.deepEqual([...on].filter((id) => !off.has(id)).sort(), ["ai-agents", "site-domains", "site-pages", "websites"]);
});

test("removing every child removes the parent and then the empty group", () => {
  const model = resolveAs("admin", { flags: { aiAgents: false }, permissions: ["agents.view"] });
  assert.deepEqual(groupIds(model), []);
  const reports = resolveAs("admin", {
    overrides: { items: Object.fromEntries(["reports-sales", "report-activity", "report-forecast", "dashboards"].map((id) => [id, { hidden: true }])) },
  });
  assert.ok(!ids(reports).has("reports"));
  assert.ok(!groupIds(reports).includes("analytics"));
  assert.equal(reports.excluded.get("reports").stage, "empty");
});

test("nesting stops at three levels and dividers are tidied", () => {
  const model = resolveAs("owner");
  let deepest = 0;
  tree.walk([...model.groups.flatMap((g) => g.items), ...model.footer], (n) => { deepest = Math.max(deepest, n.depth); });
  assert.equal(deepest, 3);
  const rep = resolveAs("salesRep").visible.get("settings");
  assert.deepEqual(rep.children.map((c) => c.id), ["settings-preferences"], "no trailing divider");
});

test("switching workspace changes labels, groups and modules", () => {
  const edu = resolveAs("owner", { workspace: "edu" });
  assert.equal(labelOf(edu, "leads"), "Applicants");
  assert.equal(edu.groups.find((g) => g.id === "crm").label, "Admissions");
  assert.ok(!ids(edu).has("forms"), "Starter plan");
  const realty = resolveAs("salesManager", { workspace: "realty" });
  assert.equal(realty.visible.get("calls").groupId, "crm");
  assert.equal(realty.groups.find((g) => g.id === "crm").items[0].label, "Listings");
  assert.ok(!ids(resolveAs("salesRep", { workspace: "realty" })).has("companies"));
});

test("a workspace can rename Leads to Prospects and search still finds both names", () => {
  const model = resolveAs("admin", { overrides: { items: { leads: { label: "Prospects" } } } });
  assert.equal(labelOf(model, "leads"), "Prospects");
  assert.equal(model.accessible.get("/leads").label, "Prospects");
  const entries = search.searchEntries(model);
  assert.equal(search.search(entries, "prosp")[0].entry.id, "leads");
  assert.equal(search.search(entries, "leads")[0].entry.id, "leads");
});

test("overrides cannot widen access, move routes or hide essential items", () => {
  const overrides = {
    items: {
      dashboard: { hidden: true },
      help: { label: "Gone", hidden: true },
      leads: { path: "/admin", permissions: [], featureFlag: null, groupId: "system", label: "x".repeat(200) },
      "settings-billing": { hidden: false, groupId: "overview" },
      "not-an-item": { label: "Injected" },
    },
    groups: { system: { label: "Hijacked" } },
  };
  const model = resolveAs("salesRep", { overrides });
  assert.ok(ids(model).has("dashboard"));
  assert.equal(labelOf(model, "help"), "Help & Support");
  assert.equal(model.visible.get("leads").path, "/leads");
  assert.equal(model.visible.get("leads").groupId, "crm");
  assert.equal(labelOf(model, "leads").length, validator.LABEL_MAX);
  assert.ok(!ids(model).has("settings-billing"));
  assert.ok(!ids(model).has("not-an-item"));
});

test("turning off Custom Navigation ignores workspace customization", () => {
  const model = resolveAs("owner", { workspace: "edu", flags: { customNavigation: false } });
  assert.equal(labelOf(model, "leads"), "Leads");
});

test("preferences pin and hide, but never reveal", () => {
  const prefs = { favorites: ["deals", "settings-billing", "ads", "deals", "ghost"], hidden: ["inbox", "dashboard"] };
  const model = resolveAs("salesRep", { prefs });
  assert.deepEqual(model.favorites.map((f) => f.id), ["deals"]);
  assert.ok(!ids(model).has("inbox"));
  assert.ok(ids(model).has("dashboard"), "essential items cannot be hidden");
  assert.ok(model.accessible.has("/inbox"), "hiding is presentation, not access");
  assert.ok(!model.accessible.has("/settings/billing"));
  const found = search.search(search.searchEntries(model), "billing");
  assert.equal(found.length, 0);
});

test("stored preferences are treated as untrusted input", () => {
  for (const raw of [null, 7, "x", [], { favorites: "deals", density: "huge", sidebarCollapsed: "yes", recents: [1, 2] }]) {
    assert.deepEqual(validator.sanitizePrefs(raw), validator.defaultPrefs());
  }
});

test("search highlights the match and ignores disabled destinations", () => {
  const entries = search.searchEntries(resolveAs("owner"));
  assert.ok(!entries.some((e) => e.id === "ads"));
  assert.deepEqual(search.highlight("Pipelines", "pel"), [["Pi", false], ["pel", true], ["ines", false]]);
  assert.equal(search.search(entries, "zzzz").length, 0);
});

test("a person with no permissions gets only the items that need none", () => {
  const model = resolveAs("custom", { permissions: [] });
  assert.deepEqual(model.groups, []);
  assert.deepEqual(model.favorites, []);
  assert.deepEqual([...model.accessible.keys()].sort(), ["/help", "/settings/preferences"]);
});
