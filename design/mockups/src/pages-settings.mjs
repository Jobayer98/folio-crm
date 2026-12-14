// Settings: general, members and invitations, teams, pipelines, audit log and erase workspace, with their dialogs.
import { members, invitations, teams, stages } from "./data.mjs";
import { ic, av, person, roleBadge, region, emptyState, errorState, skelTable, skelList, dialog, field, select, appPage } from "./kit.mjs";

const SNAV = [["sliders", "General", "settings-general.html"], ["users", "Members", "settings-members.html"], ["lock", "Roles & permissions", "settings-roles.html"], ["user-plus", "Teams", "settings-teams.html"], ["kanban", "Pipelines", "settings-pipelines.html"], ["shield", "Audit log", "settings-audit.html"]];

export const settingsPage = ({ title, file, body, dialogs = "", desc }) => appPage({
  title: `Settings: ${title}`, nav: "Settings", crumbs: [["Settings", "settings-general.html"], [title]], wide: "page-work",
  body: `
<div class="page-head" style="margin-bottom:var(--s-3)"><div><h1>Settings</h1><p>${desc || "Lantern Bay Supply. Everyone can read these; Owners and Admins can change them."}</p></div></div>
<nav class="tabs settings-tabs" aria-label="Settings sections">
  ${SNAV.map(([i, l, h]) => `<a class="tab" href="${h}"${h === file ? ' aria-current="page"' : ""}>${ic(i)}${l}</a>`).join("")}
  <a class="tab tab-danger" href="settings-erase.html"${file === "settings-erase.html" ? ' aria-current="page"' : ""}>${ic("alert")}Erase workspace</a>
</nav>
<div class="settings-body">
${body}
</div>`, dialogs });

// ---------------- General ----------------
const general = settingsPage({ title: "General", file: "settings-general.html",
  body: `
<section class="set-section"><header><h2>Workspace name</h2><p>Shown in the workspace switcher and in invitation emails.</p></header>
  <div class="set-fields">${field({ id: "g-name", label: "Name", req: true, value: "Lantern Bay Supply", attrs: "maxlength=200" })}</div></section>
<section class="set-section"><header><h2>Money and time</h2><p>Every amount uses the workspace currency. Dates, due times and report periods use the workspace time zone.</p></header>
  <div class="set-fields">
    ${field({ id: "g-cur", label: "Currency", control: `<input class="input" id="g-cur" value="USD, US dollar" disabled aria-describedby="g-cur-h">`, hint: `<span id="g-cur-h">${ic("lock", "ico-sm")} Locked once the first deal was created, so existing amounts keep their meaning.</span>` })}
    ${field({ id: "g-tz", label: "Time zone", req: true, control: select("g-tz", ["America/New_York (Eastern, EST)", "America/Chicago (Central)", "America/Los_Angeles (Pacific)", "Europe/London", "Asia/Dhaka"], "America/New_York (Eastern, EST)") })}
  </div></section>
<section class="set-section"><header><h2>Phone numbers</h2><p>Numbers typed without a country code are read in this country.</p></header>
  <div class="set-fields">${field({ id: "g-ph", label: "Default phone country", control: select("g-ph", ["Not set", "United States (+1)", "Canada (+1)", "United Kingdom (+44)", "Bangladesh (+880)"], "United States (+1)") })}</div></section>
<section class="set-section"><header><h2>About this workspace</h2><p>For support requests.</p></header>
  <dl class="fields"><div><dt>Created</dt><dd class="tabular">3 Mar 2026 by Amara Okafor</dd></div><div><dt>Workspace ID</dt><dd class="tabular">ws_4c1e9a27</dd></div></dl></section>
<div class="save-bar"><button class="btn btn-ghost" type="button">Discard changes</button><button class="btn btn-primary" type="button" data-toast="Settings saved">Save changes</button></div>` });

// ---------------- Members ----------------
const memberRows = Object.entries(members).map(([k, m]) => `<tr><td><span class="person">${av(k, "avatar-md")}<span class="cell-primary"><strong style="font-weight:500">${m.name}${k === "AO" ? ' <span class="subtle" style="font-weight:400">(you)</span>' : ""}</strong><span>${m.email}</span></span></span></td><td data-pin>${roleBadge(m.role)}</td><td>${m.status === "Active" ? '<span class="badge badge-success">Active</span>' : '<span class="badge badge-outline">Deactivated</span>'}</td><td class="hide-sm">${m.teams.join(", ") || '<span class="subtle">No team</span>'}</td><td class="col-actions">${k === "AO" ? "" : `<div class="ws-anchor"><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Actions for ${m.name}" data-menu="mm-${k}" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button><div class="menu" id="mm-${k}" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20">${m.status === "Active" ? `<button class="menu-item" role="menuitem" type="button" data-open="dlg-role">${ic("shield")}Change role…</button><button class="menu-item danger" role="menuitem" type="button" data-open="dlg-deactivate">${ic("x-circle")}Deactivate…</button>` : `<button class="menu-item" role="menuitem" type="button" data-toast="Member reactivated">${ic("undo")}Reactivate</button>`}</div></div>`}</td></tr>`).join("");

const inviteRows = invitations.map((i) => `<tr><td class="wrap-any">${i.email}</td><td data-pin>${roleBadge(i.role)}</td><td>${i.status === "Pending" ? '<span class="badge badge-info">Pending</span>' : '<span class="badge badge-outline">Expired</span>'}</td><td class="tabular nowrap hide-sm">${i.status === "Pending" ? "Expires " + i.expires : "Expired " + i.expires}</td><td class="hide-sm">${person(i.by, { muted: true })}</td><td class="nowrap" style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-toast="Invitation sent again to ${i.email}">Resend</button>${i.status === "Pending" ? `<button class="btn btn-ghost btn-sm" type="button" data-open="dlg-revoke">Revoke</button>` : ""}</td></tr>`).join("");

const membersPage = settingsPage({ title: "Members", file: "settings-members.html",
  body: `
<section class="set-section set-wide" style="padding-bottom:var(--s-6)">
  <div class="toolbar"><div><h2 class="section-title">Members</h2><p class="muted" style="font-size:var(--text-sm)">5 active, 1 deactivated. Emails are visible to Owners and Admins only.</p></div><span class="spacer"></span>
    <div class="input-icon">${ic("search")}<input class="input" placeholder="Search name or email" aria-label="Search members"></div>
    <button class="btn btn-primary" type="button" data-open="dlg-invite">${ic("user-plus")}Invite member</button></div>
  <div class="panel">${region({ label: "Members",
    data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Member</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Teams</th><th scope="col" class="col-actions"><span class="sr-only">Actions</span></th></tr></thead><tbody>${memberRows}</tbody></table></div>`,
    loading: skelTable(["Member", "Role", "Status", "Teams"], 5), empty: emptyState({ icon: "users", title: "Only you so far", body: "Invite the people you sell with." }), error: errorState("Members") })}</div>
</section>
<section class="set-section set-wide">
  <div class="toolbar"><div><h2 class="section-title">Invitations</h2><p class="muted" style="font-size:var(--text-sm)">Invitations expire after 7 days. Resending gives a new link and a new expiry.</p></div></div>
  <div class="panel"><div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Expiry</th><th scope="col">Invited by</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead><tbody>${inviteRows}</tbody></table></div></div>
</section>`,
  dialogs: dialog({ id: "dlg-invite", title: "Invite a member", desc: "They get an email with a link that works for 7 days.",
      body: `${field({ id: "inv-email", label: "Email", req: true, type: "email", value: "", ph: "name@company.com" })}
      <fieldset class="group"><legend>Role<span class="req" aria-hidden="true">*</span></legend><div class="option-cards">
        <label class="option-card"><input type="radio" name="inv-role"><span class="grow"><strong>Admin</strong><span>Manages members, teams, pipelines and settings, and sees every record.</span></span></label>
        <label class="option-card"><input type="radio" name="inv-role"><span class="grow"><strong>Manager</strong><span>Sees and reassigns the records of the teams they manage.</span></span></label>
        <label class="option-card"><input type="radio" name="inv-role" checked><span class="grow"><strong>Rep</strong><span>Works on their own leads, contacts, companies and deals.</span></span></label>
      </div></fieldset>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Sending…" data-toast="Invitation sent">Send invitation</button>` })
    + dialog({ id: "dlg-role", title: "Change Tomás Lindqvist’s role",
      body: `${field({ id: "role-new", label: "Role", req: true, control: select("role-new", ["Admin", "Manager", "Rep (current)"], "Manager") })}
      <div class="banner banner-info">${ic("info")}<div class="banner-body"><span class="muted">As a Manager, Tomás will see the records of any team he manages. Make him a manager of a team in Teams.</span></div></div>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Role changed to Manager">Change role</button>` })
    + dialog({ id: "dlg-deactivate", title: "Deactivate Tomás Lindqvist?",
      body: `<p>He is signed out and can no longer open Lantern Bay Supply. His 9 deals, 31 leads and open tasks keep him as owner until you reassign them. Onboarding tasks for his won deals will wait unassigned.</p><p>You can reactivate him later.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Deactivating…" data-toast="Tomás Lindqvist deactivated">Deactivate member</button>` })
    + dialog({ id: "dlg-revoke", title: "Revoke the invitation to jordan.ellis@lanternbay.co?",
      body: `<p>The link in their email stops working. You can invite them again later.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Revoking…" data-toast="Invitation revoked">Revoke invitation</button>` }) });

// ---------------- Teams ----------------
const teamCard = (t) => `
<section class="panel team-card">
  <div class="team-head"><div><h2 class="panel-title">${t.name}</h2><span class="list-count">${t.members.length} ${t.members.length === 1 ? "member" : "members"}, created ${t.created}</span></div>
    <div class="row" style="gap:var(--s-1)"><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-team">${ic("user-plus")}Add members</button>
    <div class="ws-anchor"><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Actions for ${t.name}" data-menu="tm-${t.name.length}" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button><div class="menu" id="tm-${t.name.length}" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20"><button class="menu-item" role="menuitem" type="button">${ic("pencil")}Rename</button><button class="menu-item danger" role="menuitem" type="button" data-open="dlg-del-team">${ic("x-circle")}Delete team…</button></div></div></div>
  </div>
  <div class="related">${t.members.map(([k, mgr]) => `<div class="related-item">${av(k, "avatar-md")}<div class="grow"><strong style="font-weight:500">${members[k].name}</strong><span>${members[k].role}</span></div>
    ${members[k].role === "Manager" ? `<span class="switch"><button type="button" role="switch" aria-checked="${mgr}" aria-label="${members[k].name} manages ${t.name}"></button><span class="subtle" style="font-size:var(--text-sm)">Manager</span></span>` : ""}
    <button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove ${members[k].name} from ${t.name}" data-toast="Removed from ${t.name}" data-undo>${ic("x")}</button></div>`).join("")}</div>
</section>`;

const teamsPage = settingsPage({ title: "Teams", file: "settings-teams.html", desc: "Teams group members so a Manager can see and reassign their team’s records. A member can be in more than one team.",
  body: `
<div class="toolbar"><span class="spacer"></span><button class="btn btn-primary" type="button" data-open="dlg-team">${ic("plus")}Create team</button></div>
${region({ label: "Teams",
  data: `<div class="stack" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));align-items:start">${teams.map(teamCard).join("")}</div>`,
  loading: `<div class="panel">${skelList(3)}</div>`,
  empty: `<div class="panel">${emptyState({ icon: "users", title: "No teams yet. Create one.", body: "Without teams, Managers see only their own records.", action: `<button class="btn btn-primary btn-sm" type="button" data-open="dlg-team">${ic("plus")}Create team</button>` })}</div>`,
  error: `<div class="panel">${errorState("Teams")}</div>` })}`,
  dialogs: dialog({ id: "dlg-team", title: "Create team",
      body: `${field({ id: "tm-name", label: "Name", req: true, value: "Mid-Atlantic", attrs: "maxlength=200" })}
      ${field({ id: "tm-mem", label: "Members", control: `<div class="input-icon">${ic("search")}<input class="input" id="tm-mem" role="combobox" aria-expanded="false" placeholder="Search active members"></div>`, hint: "Only active members are listed." })}
      <div class="row">${person("PN")}<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove Priya Nair">${ic("x")}</button><span class="switch"><button type="button" role="switch" aria-checked="true" aria-label="Priya Nair manages this team"></button><span class="subtle" style="font-size:var(--text-sm)">Manager</span></span></div>
      <p class="hint">The manager switch appears only for members with the Manager role.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Creating…" data-toast="Team created">Create team</button>` })
    + dialog({ id: "dlg-del-team", title: "Delete the Northeast team?",
      body: `<p>Priya Nair stops seeing Tomás Lindqvist’s records through this team. No member and no record is deleted.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Deleting…" data-toast="Team deleted">Delete team</button>` }) });

// ---------------- Pipelines ----------------
const stageRow = (s, i) => {
  const locked = s.cat !== "Open";
  return `<div class="stage-row${locked ? " locked" : ""}"><span class="grip" aria-hidden="true">${ic("grip")}</span>
    <input class="input" value="${s.name}" aria-label="Stage ${i + 1} name" maxlength="100">
    <div class="input-group"><input class="input tabular" value="${s.p}" aria-label="${s.name} probability"${locked ? " readonly" : ""} inputmode="numeric"><span class="affix">%</span></div>
    <span class="cat-col">${s.cat === "Won" ? `<span class="badge badge-success">${ic("check-circle")}Won</span>` : s.cat === "Lost" ? `<span class="badge badge-danger">${ic("x-circle")}Lost</span>` : '<span class="badge">Open</span>'}</span>
    <span class="deals-col subtle tabular">${[3, 2, 6, 2, 3, 2][i]} ${s.cat === "Open" ? "open" : "in last 30 days"}</span>
    ${locked ? `<span class="btn btn-icon btn-sm" aria-hidden="true"></span>` : `<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Archive stage ${s.name}" data-open="dlg-arch-stage">${ic("archive")}</button>`}</div>`;
};
const pipelinesPage = settingsPage({ title: "Pipelines", file: "settings-pipelines.html", desc: "Stages are the steps a deal moves through. Drag to reorder open stages. Won and Lost always come last and keep 100% and 0%.",
  body: `
<section class="panel stage-editor">
  <div class="editor-bar">
    <div class="tabs" role="tablist" aria-label="Pipelines" style="border:0">
      <button class="tab" role="tab" aria-selected="true" type="button">New business <span class="count">13 open</span></button>
      <button class="tab" role="tab" aria-selected="false" type="button" tabindex="-1">Renewals <span class="count">4 open</span></button>
    </div>
    <span class="spacer"></span>
    <button class="btn btn-secondary btn-sm" type="button" data-toast="New pipeline created from the template">${ic("plus")}New pipeline</button>
    <div class="ws-anchor"><button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="More pipeline actions" data-menu="pl-more" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button><div class="menu" id="pl-more" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20"><button class="menu-item" role="menuitem" type="button" data-open="dlg-arch-pipe">${ic("archive")}Archive pipeline…</button></div></div>
  </div>
  <div class="panel-body editor-name">${field({ id: "pl-name", label: "Pipeline name", req: true, value: "New business", attrs: "maxlength=200" })}</div>
  <div class="stage-row stage-head"><span></span><span>Stage</span><span>Probability</span><span class="cat-col">Category</span><span class="deals-col">Deals now</span><span></span></div>
  ${stages.map(stageRow).join("")}
  <div class="stage-row stage-add"><button class="btn btn-ghost btn-sm" type="button">${ic("plus")}Add open stage</button></div>
  <div class="panel-body" style="border-top:1px solid var(--line)"><h3 class="section-title" style="font-size:var(--text-sm);margin-bottom:var(--s-2)">Archived stages</h3>
    <div class="row"><span>Discovery</span><span class="badge badge-outline">${ic("archive")}Archived</span><span class="subtle" style="font-size:var(--text-sm)">Closed deals and history still show this name.</span></div></div>
  <div class="dialog-foot"><button class="btn btn-ghost" type="button">Discard changes</button><button class="btn btn-primary" type="button" data-toast="Pipeline saved">Save pipeline</button></div>
</section></div>`,
  dialogs: dialog({ id: "dlg-arch-stage", title: "Archive the Proposal stage?",
      body: `<div class="banner banner-warning">${ic("alert")}<div class="banner-body"><span class="banner-title">6 open deals are in this stage</span><span class="muted">Move them to another stage first. Then you can archive it.</span></div><div class="banner-actions"><a class="btn btn-secondary btn-sm" href="deals.html">Open board</a></div></div>
      <p>Archiving hides a stage from the board and from new deals. Closed deals and history keep its name. Stages are never deleted.</p>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Close</button><button class="btn btn-danger" type="button" disabled>Archive stage</button>` })
    + dialog({ id: "dlg-arch-pipe", title: "Archive New business?",
      body: `<div class="banner banner-warning">${ic("alert")}<div class="banner-body"><span class="banner-title">13 open deals are in this pipeline</span><span class="muted">Close or move them first.</span></div></div>`,
      foot: `<button class="btn btn-ghost" type="button" data-close>Close</button><button class="btn btn-danger" type="button" disabled>Archive pipeline</button>` }) });

// ---------------- Audit log ----------------
const audit = [
  ["9 Dec, 4:10 PM", "AO", "Sent an invitation", "Invitation", "wei.zhang@lanternbay.co", "", [["Role", "", "Manager"], ["Expires", "", "16 Dec 2026"]]],
  ["8 Dec, 5:02 PM", null, "Created a task", "Task", "Onboard: Archive storage boxes", "", [["Note", "", "Not created: the deal was lost, not won"]]],
  ["8 Dec, 3:47 PM", "TL", "Marked a deal as lost", "Deal", "Archive storage boxes", "deal-detail.html", [["Stage", "Proposal", "Lost"], ["Closing amount", "", "$3,900.00"], ["Loss reason", "", "Project cancelled by the client"]]],
  ["7 Dec, 11:04 AM", "TL", "Changed a deal", "Deal", "Cold-chain packaging pilot", "deal-detail.html", [["Amount", "$38,000.00", "$42,750.00"]]],
  ["7 Dec, 10:20 AM", "TL", "Changed a lead’s status", "Lead", "Owen Pritchard", "lead-detail.html", [["Status", "Contacted", "Qualified"]]],
  ["6 Dec, 9:31 AM", "HK", "Marked a deal as won", "Deal", "Holiday gift boxes", "deal-detail.html", [["Stage", "Negotiation", "Won"], ["Closing amount", "", "$19,600.00"]]],
  ["5 Dec, 2:15 PM", "DR", "Deactivated a member", "Member", "Marcus Bell", "", [["Status", "Active", "Deactivated"]]],
  ["4 Dec, 11:48 AM", "PN", "Archived a company", "Company", "Harbor Ice Co.", "", [["Archived", "", "4 Dec 2026, 11:48 AM EST"]]],
];
audit[1] = ["8 Dec, 9:00 AM", null, "Created a task", "Task", "Onboard: Holiday gift boxes", "", [["Title", "", "Onboard: Holiday gift boxes"], ["Assignee", "", "Hana Kobayashi"], ["Due", "", "13 Dec 2026, 9:31 AM EST"]]];
const auditRows = audit.map(([t, who, action, type, rec, href, ch], i) => `
<tr><td style="width:2.5rem"><button class="expand-btn" type="button" aria-expanded="${i === 3}" aria-controls="ac-${i}" aria-label="Show changes">${ic("chevron-right")}</button></td>
<td class="nowrap tabular muted">${t}</td><td>${who ? person(who) : `<span class="person subtle"><span class="avatar avatar-empty">${ic("sliders", "ico-sm")}</span>System</span>`}</td><td>${action}</td>
<td><span class="subtle">${type}</span> ${href ? `<a class="link-quiet" href="${href}">${rec}</a>` : `<span class="wrap-any">${rec}</span>`}</td></tr>
<tr id="ac-${i}"${i === 3 ? "" : " hidden"}><td colspan="5" style="padding:0"><dl class="audit-change">${ch.map(([f, a, b]) => `<dt>${f}</dt><dd>${a ? `<del>${a}</del> ${ic("chevron-right", "ico-sm subtle")} ` : ""}${b}</dd>`).join("")}</dl></td></tr>`).join("");

const auditPage = settingsPage({ title: "Audit log", file: "settings-audit.html", desc: "Every change to records, members and settings, newest first. Visible to Owners and Admins. Times in EST.",
  body: `
<div class="toolbar">
  <button class="btn btn-secondary btn-sm" type="button">${ic("note")}Record: any type${ic("chevron-down", "subtle")}</button>
  <button class="btn btn-secondary btn-sm" type="button">${ic("user")}Member: anyone${ic("chevron-down", "subtle")}</button>
  <button class="btn btn-secondary btn-sm" type="button">${ic("calendar")}Last 30 days${ic("chevron-down", "subtle")}</button>
</div>
<div class="panel">${region({ label: "Audit log",
  data: `<div class="table-wrap"><table class="table audit-table"><thead><tr><th scope="col"><span class="sr-only">Changes</span></th><th scope="col">Time</th><th scope="col">By</th><th scope="col">Action</th><th scope="col">Record</th></tr></thead><tbody>${auditRows}</tbody></table></div>
  <div class="table-foot"><span>Records you can no longer open show their name without a link.</span><button class="btn btn-secondary btn-sm" type="button">Load older entries</button></div>`,
  loading: skelTable(["", "Time", "By", "Action", "Record"], 6), empty: emptyState({ icon: "shield", title: "No activity recorded yet.", body: "Changes appear here as soon as anyone edits a record, a member or a setting." }), error: errorState("The audit log") })}</div>` });

// ---------------- Erase workspace ----------------
const erasePage = settingsPage({ title: "Erase workspace", file: "settings-erase.html",
  body: `
<section class="set-section"><header><h2 class="danger-text">Erase Lantern Bay Supply</h2><p>Only the Owner can do this.</p></header>
  <div class="set-fields">
    <div class="banner banner-danger">${ic("alert")}<div class="banner-body"><span class="banner-title">Everything in this workspace will be erased</span><span class="muted">214 contacts, 87 companies, 128 leads, 31 deals, their activities and tasks, 6 members’ access and the audit log. This cannot be undone once erasure starts.</span></div></div>
    <p class="muted">Folio waits before it starts, so you can cancel. <span class="badge badge-warning">Open decision: length of the waiting period</span></p>
    ${field({ id: "er-pw", label: "Your password", req: true, type: "password" })}
    ${field({ id: "er-name", label: "Type the workspace name to confirm", req: true, ph: "Lantern Bay Supply", hint: "Must match exactly: Lantern Bay Supply" })}
    <div><button class="btn btn-danger" type="button" disabled>${ic("alert")}Erase workspace</button></div>
  </div></section>
<section class="set-section"><header><h2>After you confirm</h2><p>What the Owner sees until erasure starts.</p></header>
  <div class="banner banner-warning">${ic("clock")}<div class="banner-body"><span class="banner-title">Erasure requested by Amara Okafor on 10 Dec 2026</span><span class="muted">Members keep access until it starts. Cancel to keep the workspace.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button" data-toast="Erasure cancelled">Cancel erasure</button></div></div>
</section>` });

export const pages = {
  "settings-general.html": general, "settings-members.html": membersPage, "settings-teams.html": teamsPage,
  "settings-pipelines.html": pipelinesPage, "settings-audit.html": auditPage, "settings-erase.html": erasePage,
};
