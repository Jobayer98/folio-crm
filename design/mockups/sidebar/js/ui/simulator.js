// Prototype controls. Not part of the product: it stands in for what the server would know about the session.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc } = FolioNav.dom;
  const icon = (n, c) => FolioNav.icons.icon(n, c);

  // Each scenario starts from clean demo data, then applies its own setup.
  const SCENARIOS = [
    { title: "Administrator sees every entitled module", role: "admin", look: "All six groups are there, down to Campaigns → Email campaigns → Journeys." },
    { title: "Sales representative sees permitted pages only", role: "salesRep", look: "No Marketing, Automation or Analytics. Settings keeps only My preferences." },
    { title: "Starter plan excludes premium modules", role: "owner", plan: "starter", look: "The workspace still has the modules, but the plan does not entitle them." },
    { title: "Switching off a feature flag", role: "admin", flags: { aiAgents: false, websiteBuilder: false }, look: "AI Agents and Websites are gone. Turn the flags back on below." },
    { title: "Switching workspace", workspace: "edu", look: "Applicants, Students and Enrolments, under Admissions, on the Starter plan." },
    { title: "Renaming Leads to Prospects", role: "admin", path: "/settings/customization/navigation", draft: (d) => { (d.items.leads ||= {}).label = "Prospects"; }, look: "The preview already says Prospects. Press “Save for everyone” and the sidebar follows." },
    { title: "Pinning Deals to favorites", role: "salesRep", prefs: { favorites: ["deals"] }, path: "/deals", look: "Deals sits under Favorites. Right-click it to unpin." },
    { title: "Collapsed sidebar with a nested menu", role: "admin", prefs: { sidebarCollapsed: true }, flyout: "reports", look: "Reports opens beside the rail, with its third level. Expanded groups are remembered." },
    { title: "Removing all children removes the group", role: "admin", overrides: { items: Object.fromEntries(["reports-sales", "report-activity", "report-forecast", "dashboards"].map((id) => [id, { hidden: true }])) }, look: "Reports has nothing left, so Reports and the Analytics heading are both gone." },
    { title: "Preferences survive a refresh", role: "admin", prefs: { favorites: ["tasks", "leads"], density: "compact", collapsedGroups: ["marketing"] }, reload: true, look: "The page reloaded. Favorites, compact density and the closed Marketing group came back." },
    { title: "Phone layout", role: "salesRep", phone: true, look: "Open the menu in the phone frame. Swipe left, tap outside or press close to dismiss." },
    { title: "Hidden pages cannot be forced back", role: "salesRep", prefs: { favorites: ["settings-billing", "settings-members"] }, overrides: { items: { "settings-billing": { hidden: false, groupId: "crm" } } }, path: "/settings/billing", look: "Pinned and overridden in storage, yet nothing appears, search finds nothing and the address is refused." },
  ];

  const WHY = { plan: "plan", module: "module off", permission: "permission", flag: "feature flag", parent: "parent hidden", workspace: "hidden by workspace", user: "hidden by you", empty: "nothing left inside", system: "not released" };

  const options = (map, selected) => Object.entries(map).map(([k, v]) => `<option value="${k}"${k === selected ? " selected" : ""}>${esc(v.label ?? v.name ?? v)}</option>`).join("");
  const select = (id, label, map, selected) => `<div class="sim-field"><label for="${id}">${label}</label><select class="select" id="${id}" data-sim="${id.slice(4)}">${options(map, selected)}</select></div>`;
  const toggle = (label, checked, attrs) => `<div class="sim-row"><span>${esc(label)}</span><span class="switch"><button type="button" role="switch" aria-checked="${checked}" aria-label="${esc(label)}" ${attrs}></button></span></div>`;

  function render({ sim, context, model, note }) {
    const { WORKSPACES, ROLES, PLANS, FLAGS, MODULES, PERMISSION_AREAS } = FolioNav.mocks;
    const ws = sim.workspaces[sim.workspace];
    const excluded = [...model.excluded.values()].filter((x) => x.item.label && x.stage !== "parent");
    const perms = ws.role === "custom"
      ? `<details open data-name="perms"><summary>Custom role permissions</summary>${PERMISSION_AREAS.map(([area, list]) => `<div class="sim-perms"><strong class="subtle">${area}</strong>${list.map((p) => `<label class="check"><input type="checkbox" data-perm="${p}"${ws.customPermissions.includes(p) ? " checked" : ""}>${p}</label>`).join("")}</div>`).join("")}</details>`
      : "";
    return `<div class="sim-head"><h2>Prototype controls</h2><button type="button" class="sb-iconbtn" data-sim-close aria-label="Close controls">${icon("x")}</button></div>
<div class="sim-body">
${note ? `<p class="sim-note" role="status">${esc(note)}</p>` : ""}
<section><h3>Context</h3>${select("sim-workspace", "Workspace", WORKSPACES, sim.workspace)}${select("sim-role", "Signed in as", ROLES, ws.role)}${select("sim-plan", "Plan", PLANS, ws.plan)}
<p class="hint">Modules in use: ${[...context.modules].map((m) => MODULES[m]).join(", ")}.</p>${perms}</section>
<section><h3>Feature flags</h3>${Object.entries(FLAGS).map(([k, v]) => toggle(v, ws.flags[k], `data-flag="${k}"`)).join("")}</section>
<section><h3>Sidebar state</h3><div class="segmented" role="group" aria-label="Sidebar state">${["ready", "loading", "empty", "error"].map((s) => `<button type="button" data-state="${s}" aria-pressed="${sim.sidebarState === s}">${s[0].toUpperCase() + s.slice(1)}</button>`).join("")}</div>
${toggle("Slow page loads", sim.slow, 'data-sim-toggle="slow"')}${toggle("Add 90 pages (scale test)", sim.stress, 'data-sim-toggle="stress"')}</section>
<section><h3>Scenarios</h3><p class="hint">Each one resets the demo data first.</p><div class="sim-scenarios">${SCENARIOS.map((s, i) => `<button type="button" data-scenario="${i}"><b>${i + 1}</b><span>${esc(s.title)}</span></button>`).join("")}</div></section>
<section><details data-name="why"><summary>${excluded.length === 1 ? "Why is 1 entry hidden?" : `Why are ${excluded.length} entries hidden?`}</summary><ul class="sim-why" style="margin-top:var(--s-2)">${excluded.map((x) => `<li><span>${esc(x.item.label)}</span><span>${WHY[x.stage]}</span></li>`).join("")}</ul></details></section>
<button type="button" class="btn btn-secondary btn-sm" data-sim-reset>${icon("rotate-ccw")}Reset all demo data</button>
</div>`;
  }

  FolioNav.simulator = { render, SCENARIOS };
})(globalThis);
