// Settings: roles and permissions, designed to hold many roles and to be run by someone who is not technical.
// The four standard roles mirror the role table and the module specifications; the custom roles are sample data for a
// feature the product does not have yet.
import { members } from "./data.mjs";
import { ic, dialog } from "./kit.mjs";
import { settingsPage } from "./pages-settings.mjs";

const scope = [["Own", "Only their own"], ["Team", "Their team’s"], ["All", "Everyone’s"]];
const wider = [["Team", "Their team’s"], ["All", "Everyone’s"]];
const yes = [["Yes", "Yes"]];

// [area, [[name, what it means, choices besides "no"]]]
const AREAS = [
  ["Customers and deals", [
    ["See records", "Leads, contacts, companies and deals", scope],
    ["Edit records", "Change details, move deals along", scope],
    ["Create records", "Add new leads, contacts, companies and deals", [["For self", "For themselves"], ["For team", "For their team"], ["Any owner", "For anyone"]]],
    ["Give records to others", "Change who owns a record", wider],
    ["Archive and restore", "Hide records that are no longer needed", wider],
    ["Convert leads", "Turn a lead into a contact and a deal", scope],
  ]],
  ["Activities and tasks", [
    ["Log calls, emails and notes", "Write down what happened", scope],
    ["Edit activities", "Correct an entry", [["Their own", "What they logged"]]],
    ["Archive activities", "Hide an entry from the timeline", [["All", "Everyone’s"]]],
    ["Assign tasks", "Choose who does a task", [["Only self", "Only to themselves"], ["Team", "To their team"], ["Anyone", "To anyone"]]],
  ]],
  ["Reports", [
    ["Dashboard, reports and search", "Numbers and search results", scope],
    ["Audit log", "Who changed what, and when", yes],
  ]],
  ["People", [
    ["See members and teams", "Names, roles and teams", yes],
    ["See email addresses", "Of the people in this workspace", yes],
    ["Invite people", "Send an invitation", [["Manager, Rep", "Managers and Reps"], ["Admin, Manager, Rep", "Admins, Managers and Reps"]]],
    ["Change roles", "Give someone a different role", [["Manager and Rep", "Between Manager and Rep"], ["Any role", "Any role"]]],
    ["Deactivate people", "Stop someone signing in", [["Managers and Reps", "Managers and Reps"], ["Anyone", "Anyone"]]],
    ["Manage teams", "Create teams and add people", yes],
  ]],
  ["Workspace", [
    ["See settings", "Name, currency and time zone", yes],
    ["Change workspace settings", "Edit name, currency and time zone", yes],
    ["Set up pipelines", "The stages deals move through", yes],
    ["Erase the workspace", "Delete everything, permanently", yes],
  ]],
];
const FLAT = AREAS.flatMap(([, rows]) => rows.map(([name]) => name));

const list = (text) => text.split("|");
const OWNER = list("All|All|Any owner|All|All|All|All|Their own|All|Anyone|All|Yes|Yes|Yes|Admin, Manager, Rep|Any role|Anyone|Yes|Yes|Yes|Yes|Yes");
const ADMIN = list("All|All|Any owner|All|All|All|All|Their own|All|Anyone|All|Yes|Yes|Yes|Manager, Rep|Manager and Rep|Managers and Reps|Yes|Yes|Yes|Yes|");
const MANAGER = list("Team|Team|For team|Team|Team|Team|Team|Their own||Team|Team||Yes||||||Yes|||");
const REP = list("Own|Own|For self|||Own|Own|Their own||Only self|Own||Yes||||||Yes|||");
const from = (base, changes) => FLAT.map((name, i) => (name in changes ? changes[name] : base[i] ?? ""));
const NOTHING = FLAT.map(() => "");
const VIEW = { "See records": "All", "Dashboard, reports and search": "All", "See members and teams": "Yes", "See settings": "Yes" };

const role = (id, name, description, perms, custom = false) => ({ id, name, description, perms: from(perms, {}), custom });
const ROLES = [
  role("owner", "Owner", "Runs the business. Can do everything.", OWNER),
  role("admin", "Admin", "Runs the CRM day to day.", ADMIN),
  role("manager", "Manager", "Leads a sales team.", MANAGER),
  role("rep", "Rep", "Sells and looks after their own customers.", REP),
  role("director", "Sales director", "Oversees every team’s pipeline.", from(MANAGER, { "See records": "All", "Edit records": "All", "Give records to others": "All", "Archive and restore": "All", "Convert leads": "All", "Dashboard, reports and search": "All" }), true),
  role("ops", "Sales operations", "Keeps pipelines and data in order.", from(ADMIN, { "Invite people": "", "Change roles": "", "Deactivate people": "" }), true),
  role("marketing", "Marketing", "Brings in leads and hands them over.", from(REP, { "See records": "All", "Create records": "Any owner", "Dashboard, reports and search": "All", "Convert leads": "" }), true),
  role("support", "Support agent", "Answers customers. Does not sell.", from(REP, { "See records": "All", "Log calls, emails and notes": "All", "Create records": "", "Convert leads": "" }), true),
  role("finance", "Finance", "Checks won deals and reports.", from(NOTHING, VIEW), true),
  role("auditor", "Read only", "Looks, never changes.", from(NOTHING, { ...VIEW, "Audit log": "Yes" }), true),
];

const people = Object.entries(members).filter(([, m]) => m.status === "Active").map(([code, m]) => ({ code, name: m.name, email: m.email, role: m.role.toLowerCase(), manages: code === "PN" ? "Northeast" : "", team: code === "PN" ? ["Tomás Lindqvist"] : [] }));

const cancel = `<button class="btn btn-ghost" type="button" data-close>Cancel</button>`;
const newRole = dialog({
  id: "dlg-new", title: "New role", desc: "Start from a role that is close to what you need. You change the rest next.",
  body: `<div class="field"><label class="label" for="new-name">Role name<span class="req" aria-hidden="true">*</span></label><input class="input" id="new-name" maxlength="60" required placeholder="For example, Account manager" aria-describedby="new-err"><span class="field-error" id="new-err" hidden></span></div>
    <div class="field"><label class="label" for="new-base">Start from</label><select class="select" id="new-base" aria-describedby="new-about"></select><span class="hint" id="new-about"></span></div>`,
  foot: `${cancel}<button class="btn btn-primary" type="button" id="new-save">Continue</button>`,
});
const change = dialog({
  id: "dlg-change", title: "Change role", size: "dialog-lg",
  body: `<div class="field"><label class="label" for="chg-role">New role</label><select class="select" id="chg-role" aria-describedby="chg-about"></select><span class="hint" id="chg-about"></span></div>
    <div id="chg-diff" class="rp-diff" aria-live="polite"></div>
    <div class="field" id="chg-confirm" hidden><label class="label" for="chg-name">To confirm, type <strong id="chg-word"></strong></label><input class="input" id="chg-name" autocomplete="off"></div>`,
  foot: `${cancel}<button class="btn btn-primary" type="button" id="chg-save" data-toast="Role changed">Change role</button>`,
});
const remove = dialog({
  id: "dlg-delete", title: "Delete this role?",
  body: `<p id="del-text"></p>`,
  foot: `${cancel}<button class="btn btn-danger" type="button" id="del-save" data-toast="Role deleted">Delete role</button>`,
});

const script = `<script type="module">
const AREAS = ${JSON.stringify(AREAS)};
const PERMS = AREAS.flatMap(([, rows]) => rows);
const FLAT = PERMS.map(([n]) => n);
const roles = ${JSON.stringify(ROLES)};
const people = ${JSON.stringify(people)};
const $ = (s) => document.querySelector(s);
const root = $("#rp");
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const icon = (n) => '<svg aria-hidden="true" class="ico ico-sm"><use href="#i-' + n + '"/></svg>';
const state = { view: "roles", id: null, q: "", picked: [], diffOnly: true, draft: null, note: "", manage: true };
const byId = (id) => roles.find((r) => r.id === id);
const holders = (r) => people.filter((p) => p.role === r.id);
const at = (perms, name) => perms[FLAT.indexOf(name)];
const word = (i, v) => (v ? PERMS[i][2].find((o) => o[0] === v)[1] : "No");
const count = (n) => n + (n === 1 ? " person" : " people");
const reach = (r) => ({ All: "Everyone’s records", Team: "Their own and their team’s", Own: "Only their own" })[at(r.perms, "See records")] || "No records";
const sees = (p) => {
  const s = at(byId(p.role).perms, "See records");
  if (s === "All") return "Everyone’s records";
  if (s === "Team") return p.team.length ? "Their own records and " + p.team.join(", ") + "’s (" + p.manages + " team)" : "Only their own records. Manages no team yet";
  return s ? "Only their own records" : "No records";
};
const face = (p) => '<span class="avatar" aria-hidden="true">' + p.code + "</span>";
const faces = (who) => '<span class="rp-faces">' + who.map(face).join("") + "</span>";
const kind = (r) => r.custom ? '<span class="badge badge-accent">Your role</span>' : '<span class="badge">Built in</span>';

const tabs = () => '<div class="segmented" role="group" aria-label="Show">' + [["roles", "Roles", roles.length], ["people", "People", people.length]].map(([v, l, n]) => '<button type="button" data-view="' + v + '" aria-pressed="' + (state.view === v) + '">' + l + " (" + n + ")</button>").join("") + "</div>";
const search = (label) => '<div class="input-icon">' + icon("search") + '<input class="input" id="rp-q" placeholder="' + label + '" aria-label="' + label + '" value="' + esc(state.q) + '"></div>';
const match = (text) => text.toLowerCase().includes(state.q.trim().toLowerCase());
const none = (cols, what) => '<tr><td colspan="' + cols + '" class="rp-none">No ' + what + " matches “" + esc(state.q) + "”.</td></tr>";
const back = () => '<button type="button" class="rp-back" data-view="roles">' + icon("chevron-left") + "All roles</button>";

const rolesView = () => {
  const rows = roles.filter((r) => match(r.name + " " + r.description));
  const picked = state.picked.length;
  return '<p class="rp-intro">A role decides what a person can see and do. Everyone has one role. Open a role to see it in full, or tick two or three to compare them.</p>' +
    '<div class="toolbar">' + tabs() + search("Search roles") + '<span class="spacer"></span>' +
    (picked ? '<span class="subtle">' + (picked < 2 ? "Tick one more to compare" : picked + " selected") + '</span><button class="btn btn-secondary" type="button" data-compare ' + (picked < 2 ? "disabled" : "") + ">Compare</button>" : "") +
    (state.manage ? '<button class="btn btn-primary" type="button" data-new data-open="dlg-new">' + icon("plus") + "New role</button>" : "") + "</div>" +
    '<div class="panel"><table class="table rp-list"><thead><tr><th scope="col" class="col-check"><span class="sr-only">Compare</span></th><th scope="col">Role</th><th scope="col">Type</th><th scope="col">Can see</th><th scope="col">Who has it</th></tr></thead><tbody>' +
    (rows.map((r) => {
      const who = holders(r), on = state.picked.includes(r.id);
      return '<tr data-row="' + r.id + '"><td class="col-check"><span class="check"><input type="checkbox" data-pick="' + r.id + '" aria-label="Compare ' + esc(r.name) + '"' + (on ? " checked" : "") + (!on && picked === 3 ? " disabled" : "") + "></span></td>" +
        '<td data-cell="name"><button type="button" class="rp-name" data-role-open="' + r.id + '">' + esc(r.name) + "</button><span class='rp-desc'>" + esc(r.description) + "</span></td>" +
        '<td data-cell="type">' + kind(r) + '</td><td data-cell="reach">' + reach(r) + '</td><td data-cell="people">' +
        (who.length ? faces(who) + count(who.length) : '<span class="subtle">No one yet</span>') + "</td></tr>";
    }).join("") || none(5, "role")) + "</tbody></table></div>";
};

const peopleView = () => {
  const rows = people.filter((p) => match(p.name + " " + p.email));
  return '<p class="rp-intro">Look someone up to check what they can see, or to give them a different role.</p>' +
    '<div class="toolbar">' + tabs() + search("Search by name or email") + "</div>" +
    '<div class="panel"><table class="table rp-list"><thead><tr><th scope="col">Person</th><th scope="col">Role</th><th scope="col">Can see</th><th scope="col" class="col-actions"><span class="sr-only">Actions</span></th></tr></thead><tbody>' +
    (rows.map((p) => '<tr><td data-cell="name"><span class="person">' + face(p) + "<span><strong>" + esc(p.name) + "</strong><span class='rp-desc'>" + p.email + "</span></span></span></td>" +
      '<td data-cell="type"><button type="button" class="rp-name" data-role-open="' + p.role + '">' + esc(byId(p.role).name) + "</button></td>" +
      '<td data-cell="reach">' + sees(p) + '</td><td data-cell="people">' + (state.manage ? '<button type="button" class="btn btn-secondary btn-sm" data-change="' + p.code + '" data-open="dlg-change">Change role</button>' : "") + "</td></tr>").join("") || none(4, "person")) +
    "</tbody></table></div>";
};

const inShort = (perms) => {
  const see = at(perms, "See records"), edit = at(perms, "Edit records");
  const whose = { Own: "only their own customers and deals", Team: "their own and their team’s customers and deals", All: "everyone’s customers and deals" };
  const lines = [[!!see, see ? "Sees " + whose[see] : "Cannot see customers or deals"]];
  lines.push([!!edit, edit ? "Edits " + (edit === see ? "the records they see" : whose[edit]) : "Cannot edit any record"]);
  const manages = at(perms, "Invite people") || at(perms, "Change roles") || at(perms, "Deactivate people");
  lines.push([!!manages, manages ? "Can manage people" : "Cannot invite or manage people"]);
  const settings = at(perms, "Change workspace settings") || at(perms, "Set up pipelines");
  lines.push([!!settings, settings ? "Can change workspace settings" : "Cannot change workspace settings"]);
  return '<ul class="rp-short">' + lines.map(([ok, text]) => '<li class="' + (ok ? "on" : "off") + '">' + icon(ok ? "check" : "x") + "<span>" + text + "</span></li>").join("") + "</ul>";
};

const control = (i, v, editing) => {
  const [name, , options] = PERMS[i];
  if (!editing) return v ? '<span class="rp-val">' + (v === "Yes" ? icon("check") + "Yes" : esc(word(i, v))) + "</span>" : '<span class="subtle">No</span>';
  if (options.length === 1 && options[0][0] === "Yes") return '<span class="switch"><button type="button" role="switch" aria-checked="' + !!v + '" aria-label="' + name + '" data-switch="' + i + '"></button><span aria-hidden="true">' + (v ? "Yes" : "No") + "</span></span>";
  return '<select class="select" data-perm="' + i + '" aria-label="' + name + '">' + [["", "No"], ...options].map(([code, label]) => '<option value="' + code + '"' + (code === v ? " selected" : "") + ">" + label + "</option>").join("") + "</select>";
};
const changed = () => state.draft ? state.draft.filter((v, i) => v !== byId(state.id).perms[i]).length : 0;

const roleView = () => {
  const r = byId(state.id), who = holders(r), editing = !!state.draft, perms = state.draft || r.perms;
  let n = 0;
  const areas = AREAS.map(([area, rows]) => '<section class="rp-area"><h3>' + area + "</h3><dl>" + rows.map(([name, help]) => {
    const i = n++;
    return "<div><dt>" + name + "<span>" + help + "</span></dt><dd>" + control(i, perms[i], editing) + "</dd></div>";
  }).join("") + "</dl></section>").join("");
  const actions = !state.manage || editing ? "" :
    '<button class="btn btn-secondary" type="button" data-new="' + r.id + '" data-open="dlg-new">Duplicate</button>' +
    (r.custom ? '<button class="btn btn-secondary" type="button" data-delete data-open="dlg-delete"' + (who.length ? " disabled" : "") + '>Delete</button><button class="btn btn-primary" type="button" data-edit>Edit role</button>' : "");
  const note = !state.manage ? "" : !r.custom ? icon("lock") + " Built-in roles stay as they are, so you always have a safe default. To change one, duplicate it." : who.length && !editing ? "To delete this role, first give its people another one." : "";
  const n2 = changed();
  return back() +
    '<div class="rp-head"><div><h2>' + esc(r.name) + " " + kind(r) + '</h2><p class="muted">' + esc(r.description) + "</p></div><div class='rp-actions'>" + actions + "</div></div>" +
    (note ? '<p class="rp-locked muted">' + note + "</p>" : "") +
    '<div class="rp-detail"><div class="rp-areas panel">' + areas + "</div>" +
    '<aside class="rp-side"><div class="panel rp-who"><h3>In short</h3>' + inShort(perms) + "</div>" +
    '<div class="panel rp-who"><h3>Who has this role</h3>' + (who.length ? who.map((p) => '<div class="rp-person">' + face(p) + "<div><strong>" + esc(p.name) + "</strong><span>" + sees(p) + "</span>" + (state.manage && !editing ? '<button type="button" class="rp-name" data-change="' + p.code + '" data-open="dlg-change">Change role</button>' : "") + "</div></div>").join("") : '<p class="muted">No one yet.</p>') + "</div></aside></div>" +
    (editing ? '<div class="rp-save">' + (state.note ? '<p class="rp-warn" role="status">' + state.note + "</p>" : "") + '<span><strong>' + (n2 ? n2 + (n2 === 1 ? " change" : " changes") : "No changes yet") + "</strong>" + (who.length ? " · affects " + count(who.length) : "") + '</span><span class="spacer"></span><button class="btn btn-ghost" type="button" data-cancel>Cancel</button><button class="btn btn-primary" type="button" data-save' + (n2 ? "" : " disabled") + ">Save changes</button></div>" : "");
};

const compareView = () => {
  const picked = state.picked.map(byId);
  let n = 0;
  const body = AREAS.map(([area, rows]) => {
    const lines = rows.map(([name]) => {
      const i = n++, row = picked.map((r) => r.perms[i]);
      if (state.diffOnly && new Set(row).size === 1) return "";
      return "<tr><th scope='row'>" + name + "</th>" + row.map((v, c) => '<td data-role="' + esc(picked[c].name) + '">' + (v ? esc(word(i, v)) : '<span class="subtle">No</span>') + "</td>").join("") + "</tr>";
    }).join("");
    return lines && '<tr class="rp-group"><th scope="colgroup" colspan="' + (picked.length + 1) + '">' + area + "</th></tr>" + lines;
  }).join("");
  return back() + '<div class="rp-head"><div><h2>Compare roles</h2></div><div class="rp-actions"><label class="check"><input type="checkbox" id="rp-diffonly"' + (state.diffOnly ? " checked" : "") + ">Show only differences</label></div></div>" +
    '<div class="panel"><table class="table rp-compare"><thead><tr><th scope="col"><span class="sr-only">Permission</span></th>' + picked.map((r) => '<th scope="col"><button type="button" class="rp-name" data-role-open="' + r.id + '">' + esc(r.name) + "</button></th>").join("") + "</tr></thead><tbody>" +
    (body || '<tr><td colspan="' + (picked.length + 1) + '" class="rp-none">These roles can do exactly the same things.</td></tr>') + "</tbody></table></div>";
};

const render = () => {
  root.innerHTML = (state.manage ? "" : '<div class="banner banner-info">' + icon("lock") + '<div class="banner-body">You can look, but only an Owner or Admin can change roles.</div></div>') +
    ({ roles: rolesView, people: peopleView, role: roleView, compare: compareView })[state.view]();
};
const go = (view, more = {}) => { Object.assign(state, { view, q: "", draft: null, note: "" }, more); render(); document.querySelector(".page").scrollTo(0, 0); window.scrollTo(0, 0); if (root.getBoundingClientRect().top < 0) root.scrollIntoView(); };

// Nobody can change what they cannot see: these follow "See records" down.
const FOLLOWS = ["Edit records", "Convert leads", "Log calls, emails and notes"];
const RANK = { "": 0, Own: 1, Team: 2, All: 3 };
const setPerm = (i, v) => {
  state.draft[i] = v;
  if (FLAT[i] !== "See records") return;
  const lowered = FOLLOWS.filter((name) => RANK[at(state.draft, name)] > RANK[v]);
  lowered.forEach((name) => (state.draft[FLAT.indexOf(name)] = v));
  state.note = lowered.length ? "We also reduced " + lowered.join(", ").toLowerCase() + ", because people cannot change what they cannot see." : "";
};

let person;
const about = () => { const r = byId($("#new-base").value); $("#new-about").textContent = r.description + " Sees " + reach(r).toLowerCase() + "."; };
root.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) {
    const row = !e.target.closest("input, .check") && e.target.closest("tr[data-row]");
    if (row) go("role", { id: row.dataset.row });
    return;
  }
  const d = b.dataset;
  if (d.view) go(d.view);
  else if (d.roleOpen) go("role", { id: d.roleOpen });
  else if ("compare" in d) go("compare");
  else if ("edit" in d) { state.draft = [...byId(state.id).perms]; state.note = ""; render(); }
  else if ("cancel" in d) { state.draft = null; render(); }
  else if ("save" in d) { byId(state.id).perms = state.draft; state.draft = null; render(); window.folioToast("Role saved"); }
  else if (d.switch) { setPerm(+d.switch, state.draft[d.switch] ? "" : "Yes"); render(); root.querySelector('[data-switch="' + d.switch + '"]').focus(); }
  else if ("delete" in d) $("#del-text").textContent = byId(state.id).name + " is removed from the list. No one has it, so nobody loses access.";
  else if (d.change) openChange(d.change);
  else if ("new" in d) {
    $("#new-base").innerHTML = roles.filter((r) => r.id !== "owner").map((r) => '<option value="' + r.id + '"' + (r.id === (d.new || "rep") ? " selected" : "") + ">" + esc(r.name) + "</option>").join("");
    $("#new-name").value = ""; $("#new-err").hidden = true; about();
  }
});
root.addEventListener("input", (e) => {
  if (e.target.id !== "rp-q") return;
  state.q = e.target.value; render();
  const q = $("#rp-q"); q.focus(); q.setSelectionRange(q.value.length, q.value.length);
});
root.addEventListener("change", (e) => {
  const t = e.target;
  if (t.dataset.pick) { state.picked = t.checked ? [...state.picked, t.dataset.pick] : state.picked.filter((x) => x !== t.dataset.pick); render(); root.querySelector('[data-pick="' + t.dataset.pick + '"]').focus(); }
  else if (t.dataset.perm) { setPerm(+t.dataset.perm, t.value); render(); root.querySelector('[data-perm="' + t.dataset.perm + '"]').focus(); }
  else if (t.id === "rp-diffonly") { state.diffOnly = t.checked; render(); }
});

$("#new-base").addEventListener("change", about);
$("#new-save").addEventListener("click", () => {
  const name = $("#new-name").value.trim();
  const problem = !name ? "Enter a name for the role." : roles.some((r) => r.name.toLowerCase() === name.toLowerCase()) ? "You already have a role with this name." : "";
  $("#new-err").textContent = problem; $("#new-err").hidden = !problem;
  if (problem) return $("#new-name").focus();
  const source = byId($("#new-base").value), id = "custom" + Date.now();
  roles.push({ id, name, description: "Based on " + source.name + ".", perms: [...source.perms], custom: true });
  $("#dlg-new").hidden = true;
  go("role", { id });
  state.draft = [...source.perms]; render();
});
$("#del-save").addEventListener("click", () => {
  roles.splice(roles.indexOf(byId(state.id)), 1);
  state.picked = state.picked.filter((x) => x !== state.id);
  $("#dlg-delete").hidden = true; go("roles");
});

const openChange = (code) => {
  person = people.find((p) => p.code === code);
  $("#dlg-change-t").textContent = "Change " + person.name + "’s role";
  $("#chg-role").innerHTML = roles.map((r) => '<option value="' + r.id + '"' + (r.id === person.role ? " selected" : "") + ">" + esc(r.name) + (r.id === person.role ? " (current)" : "") + "</option>").join("");
  $("#chg-name").value = "";
  diff();
};
const diff = () => {
  const now = byId(person.role), next = byId($("#chg-role").value), first = person.name.split(" ")[0];
  const same = now === next, owner = next.id === "owner" && !same;
  $("#chg-about").textContent = next.description;
  $("#chg-confirm").hidden = !owner; $("#chg-word").textContent = first;
  $("#chg-save").disabled = same || (owner && $("#chg-name").value.trim() !== first);
  if (same) { $("#chg-diff").innerHTML = '<p class="muted">Choose another role to see what changes for ' + first + ".</p>"; return; }
  const gains = [], losses = [];
  PERMS.forEach(([name, , options], i) => {
    const a = now.perms[i], b = next.perms[i];
    if (a === b) return;
    const codes = options.map((o) => o[0]);
    const up = !a || (b !== "" && codes.indexOf(b) > codes.indexOf(a));
    (up ? gains : losses).push("<li><strong>" + name + "</strong><span>" + (b === "Yes" ? "Yes" : word(i, b)) + (a && b ? ", was " + word(i, a).toLowerCase() : "") + "</span></li>");
  });
  const column = (cls, title, items) => items.length ? '<div class="' + cls + '"><h3>' + title + " (" + items.length + ")</h3><ul>" + items.join("") + "</ul></div>" : "";
  const note = at(next.perms, "See records") === "Team" && !person.team.length ? '<p class="rp-warn">' + first + " manages no team yet, so will see only their own records until you make them a team manager in Teams.</p>" : "";
  $("#chg-diff").innerHTML = (owner ? '<p class="rp-warn">An Owner can do everything, including removing you and erasing the workspace.</p>' : "") + note +
    (losses.length ? "" : '<p class="muted">Nothing is taken away.</p>') + (gains.length ? "" : '<p class="muted">Nothing is added.</p>') + '<div class="rp-cols' + (gains.length && losses.length ? "" : " rp-one") + '">' + column("rp-gain", first + " gets more", gains) + column("rp-loss", first + " gets less", losses) + "</div>";
};
$("#chg-role").addEventListener("change", diff);
$("#chg-name").addEventListener("input", diff);
$("#chg-save").addEventListener("click", () => { person.role = $("#chg-role").value; $("#dlg-change").hidden = true; render(); });

document.querySelectorAll("[data-as]").forEach((b) => b.addEventListener("click", () => {
  state.manage = b.dataset.as === "owner";
  document.querySelectorAll("[data-as]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  go(state.view === "compare" || state.view === "role" ? state.view : "roles");
}));
render();
</script>`;

const page = settingsPage({
  title: "Roles & permissions", file: "settings-roles.html",
  desc: "Lantern Bay Supply. Decide what each person can see and do.",
  body: `<section class="set-section set-wide" id="rp"></section>`,
  dialogs: newRole + change + remove + script,
}).replace('<div class="mock-bar" role="group" aria-label="Mockup controls">', `<div class="mock-bar" role="group" aria-label="Mockup controls"><span class="subtle">View as</span><div class="segmented"><button type="button" data-as="owner" aria-pressed="true">Owner</button><button type="button" data-as="rep" aria-pressed="false">Rep</button></div>`)
  .replace(/<div class="segmented" data-statebar>.*?<\/div>/s, "");

export const pages = { "settings-roles.html": page };
