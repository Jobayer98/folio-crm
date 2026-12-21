// Post-MVP wave W1 (D129–D131): customization, saved views, import and export, reassignment, departments, merge and sharing.
// Mockups only, in the approved design system. Sample workspace: Lantern Bay Supply.
import { ic, person, region, emptyState, errorState, skelTable, dialog, field, select, leadBadge } from "./kit.mjs";
import { fullPage, postSettings, proposedNote, th, sw } from "./post-kit.mjs";

const wizardCss = (names) => `<style>${names.map((n) => `body[data-state="${n}"] [data-when="${n}"]`).join(",")}{display:block}</style>`;

// ---------------- Settings → Customization ----------------
const fields = [
  ["Packaging type", "packaging_type", "Pick list (6 options)", true, "412 leads"],
  ["Monthly volume", "monthly_volume", "Number (0 decimals)", false, "388 leads"],
  ["Delivery region", "delivery_region", "Pick list (4 options)", false, "301 leads"],
  ["Trade fair badge ID", "trade_fair_badge", "Text", false, "57 leads"],
  ["Sample sent on", "sample_sent_on", "Date", false, "96 leads"],
];
const fieldRows = fields.map(([l, k, t, req, used]) => `<tr><td><span class="cell-primary"><strong style="font-weight:500">${l}</strong><span class="tabular">${k}</span></span></td><td>${t}</td><td data-pin>${req ? `<span class="badge badge-accent">Required</span>` : `<span class="badge badge-outline">Optional</span>`}</td><td class="hide-sm muted">${used}</td><td class="nowrap" style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-field">${ic("pencil")}Edit</button></td></tr>`).join("");
const options = (list) => list.map(([label, key, note]) => `<tr><td>${ic("grip", "subtle")} ${label}</td><td class="tabular muted hide-sm">${key}</td><td>${note || ""}</td><td class="nowrap" style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-toast="Rename ${label}">Rename</button><button class="btn btn-ghost btn-sm" type="button" ${note && note.includes("default") ? `disabled title="Used as a default by a capture source"` : `data-toast="${label} archived"`}>Archive</button></td></tr>`).join("");
const sources = [["Website", "WEBSITE", `<span class="badge badge-outline">Default of 2 lead sources</span>`], ["Referral", "REFERRAL"], ["Phone", "PHONE"], ["Email", "EMAIL"], ["Walk-in", "WALK_IN"], ["Event", "EVENT"], ["Social media", "SOCIAL_MEDIA"], ["Advertising", "ADVERTISING", `<span class="badge badge-outline">Default of 1 lead source</span>`], ["Partner", "PARTNER"], ["Packaging Expo 2026", "PACKAGING_EXPO_2026", `<span class="badge badge-info">Added 4 Dec</span>`], ["Other", "OTHER"]];
const stages = [["Prospect", "PROSPECT"], ["Customer", "CUSTOMER"], ["Former customer", "FORMER_CUSTOMER"]];
const tags = [["Newsletter", "var(--accent)", 214], ["Sample requested", "var(--warning)", 37], ["Key account", "var(--success)", 12], ["Reorder due", "var(--info)", 29]];

const typeCards = [["Text", "A short line, up to 255 characters"], ["Long text", "Notes up to 10,000 characters"], ["Number", "With 0 to 6 decimals"], ["Money", "In USD, like a deal amount"], ["Date", "A calendar date"], ["Yes or no", "A checkbox"], ["Pick list", "One option from a list"], ["Multi pick list", "Up to 20 options"], ["Link", "A web address"], ["Email", "An email address"], ["Phone", "A phone number in international form"]];
const fieldDialog = dialog({ id: "dlg-field", title: "New field on leads", size: "dialog-lg", desc: "Fields appear in lead forms, on the lead page, as list columns and in filters.",
  body: `<div class="pair">${field({ id: "f-label", label: "Label", req: true, value: "Packaging type", attrs: "maxlength=60" })}${field({ id: "f-key", label: "Key", value: "packaging_type", hint: "Used by imports and the API. It cannot change after saving." })}</div>
  <fieldset class="group"><legend>Type<span class="req" aria-hidden="true">*</span></legend><span class="hint hint-tight">The type cannot change later. To change it, create a new field.</span>
  <div class="option-cards" style="grid-template-columns:repeat(auto-fill,minmax(11rem,1fr))">${typeCards.map(([t, d], i) => `<label class="option-card"><input type="radio" name="f-type" ${i === 6 ? "checked" : ""}><span><strong>${t}</strong><span class="muted" style="display:block;font-size:var(--text-sm)">${d}</span></span></label>`).join("")}</div></fieldset>
  <div class="field"><span class="label">Options</span><div class="stack" style="gap:var(--s-2)">${["Corrugated boxes", "Pallet wrap", "Cold-chain liners", "Mailers", "Custom print", "Other"].map((o) => `<div class="input-group"><span class="affix">${ic("grip")}</span><input class="input" value="${o}" aria-label="Option"></div>`).join("")}<button class="btn btn-ghost btn-sm" type="button">${ic("plus")}Add option</button></div></div>
  ${field({ id: "f-help", label: "Help text", value: "What the lead mainly buys from us", attrs: "maxlength=200" })}
  <label class="row" style="gap:var(--s-2)"><input type="checkbox" checked> Required when a lead is created or edited</label>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Field created">Create field</button>` });

const customization = postSettings({ title: "Customization", tab: "settings-customization.html",
  desc: "Your own fields, pick lists and tags. Owners and Admins change fields and pick lists; Managers also manage tags.",
  body: `${proposedNote("D129")}
<section class="set-section set-wide" style="padding-bottom:var(--s-6)">
  <div class="toolbar"><div><h2 class="section-title">Fields</h2><p class="muted" style="font-size:var(--text-sm)">5 of 100 fields on leads. Drag to change the order in forms.</p></div><span class="spacer"></span>
    <div class="segmented" role="group" aria-label="Record type"><button type="button" aria-pressed="true">Leads</button><button type="button" aria-pressed="false">Contacts</button><button type="button" aria-pressed="false">Companies</button><button type="button" aria-pressed="false">Deals</button></div>
    <button class="btn btn-primary btn-sm" type="button" data-open="dlg-field">${ic("plus")}New field</button></div>
  <div class="panel">${region({ label: "Fields", data: `<div class="table-wrap"><table class="table stackable">${th(["Field", "Type", "Required", "Filled on", ""])}<tbody>${fieldRows}</tbody></table></div>
    <details style="padding:var(--s-3) var(--s-4);border-top:1px solid var(--line)"><summary class="muted">Archived fields (1)</summary><p style="margin-top:var(--s-2)"><span class="cell-primary"><strong style="font-weight:500">Old account code</strong><span>Text. Values kept and shown read-only on 140 leads.</span></span> <button class="btn btn-ghost btn-sm" type="button" data-toast="Field restored">Restore</button></p></details>`,
    loading: skelTable(["Field", "Type", "Required", "Filled on"], 4),
    empty: emptyState({ icon: "list", title: "No fields of your own yet", body: "Add the details your team records about every lead, such as what they buy or how much.", action: `<button class="btn btn-primary" type="button" data-open="dlg-field">${ic("plus")}New field</button>` }),
    error: errorState("Fields") })}</div>
</section>
<section class="set-section"><header><h2>Lead sources</h2><p>Where a lead came from. Keys never change, so reports and imports stay correct when you rename.</p></header>
  <div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Source", "Key", "Note", ""])}<tbody>${options(sources)}</tbody></table></div><div class="table-foot"><button class="btn btn-ghost btn-sm" type="button" data-toast="Opens a new source">${ic("plus")}Add source</button></div></div></section>
<section class="set-section"><header><h2>Lifecycle stages</h2><p>Tells prospects from customers on contacts and companies. Nothing changes a stage automatically.</p></header>
  <div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Stage", "Key", "Note", ""])}<tbody>${options(stages)}</tbody></table></div><div class="table-foot"><button class="btn btn-ghost btn-sm" type="button">${ic("plus")}Add stage</button></div></div></section>
<section class="set-section"><header><h2>Tags</h2><p>Quick labels anyone who can edit a record can add. At most 20 on one record.</p></header>
  <div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Tag", "Records", ""])}<tbody>${tags.map(([n, c, k]) => `<tr><td><span class="chip" style="border-color:${c}"><span aria-hidden="true" style="width:.5rem;height:.5rem;border-radius:50%;background:${c};display:inline-block"></span>${n}</span></td><td class="tabular">${k}</td><td class="nowrap" style="text-align:right"><button class="btn btn-ghost btn-sm" type="button">Edit</button><button class="btn btn-ghost btn-sm" type="button" data-toast="${n} archived">Archive</button></td></tr>`).join("")}</tbody></table></div><div class="table-foot"><button class="btn btn-ghost btn-sm" type="button">${ic("plus")}New tag</button></div></div></section>`,
  dialogs: fieldDialog });

// ---------------- Leads with saved views ----------------
const L = [
  ["Owen Pritchard", "Summit Ridge Brewing", "Qualified", "Event", 82, "Hot", "Custom print", "TL", "6 Dec"],
  ["Ruth Abernathy", "Greenleaf Grocers", "New", "Website", 64, "Warm", "Corrugated boxes", "HK", "9 Dec"],
  ["Jordan Ellis", "Harborline Freight", "New", "Website", 71, "Hot", "Cold-chain liners", "PN", "10 Dec"],
  ["Nadia Haddad", "Pinecrest Florists", "New", "Walk-in", 35, "Cold", "Mailers", "HK", "8 Dec"],
  ["Grace Whitfield", "Bellwether Dental Group", "Contacted", "Phone", 48, "Warm", "Other", "PN", "2 Dec"],
  ["Samuel Adeyemi", "", "New", "Social media", 22, "Cold", "", null, "30 Nov"],
];
const band = (b) => ({ Hot: `<span class="badge badge-danger">Hot</span>`, Warm: `<span class="badge badge-warning">Warm</span>`, Cold: `<span class="badge badge-outline">Cold</span>` }[b]);
const leadRows = L.map(([n, c, s, src, sc, b, pk, o, cr]) => `<tr><td><span class="cell-primary"><a href="lead-detail.html" style="font-weight:500">${n}</a><span>${c || "No company"}</span></span></td><td data-pin>${leadBadge(s)}</td><td class="hide-sm">${src}</td><td class="tabular nowrap"><button class="btn btn-ghost btn-sm" type="button" aria-label="Why score ${sc}" data-toast="Website +20, Cold-chain liners +30, Monthly volume over 5,000 +25">${sc} ${band(b)}</button></td><td class="hide-sm">${pk || `<span class="subtle">Empty</span>`}</td><td>${person(o, { muted: true })}</td><td class="tabular hide-sm">${cr}</td></tr>`).join("");
const views = [["All leads", ""], ["My open leads", ""], ["Hot web leads", `<span class="badge badge-outline" style="margin-left:4px">Northeast</span>`, true], ["Packaging Expo", `<span class="badge badge-warning" style="margin-left:4px">${ic("alert", "ico-sm")}Needs attention</span>`]];
const exportDialog = dialog({ id: "dlg-export", title: "Export leads", desc: "The list as it is now: the view Hot web leads, 126 leads you can see.",
  body: `<fieldset class="group"><legend>Columns</legend><span class="hint hint-tight">Only fields you can see. Drag to reorder.</span>
    <div class="stack" style="gap:var(--s-2)">${["Name", "Company", "Status", "Source", "Score", "Packaging type", "Owner", "Created", "Email", "Phone"].map((c, i) => `<label class="row" style="gap:var(--s-2)">${ic("grip", "subtle")}<input type="checkbox" ${i < 8 ? "checked" : ""}> ${c}</label>`).join("")}</div></fieldset>
    <div class="banner banner-info" style="margin-top:var(--s-4)">${ic("info")}<div class="banner-body"><span class="muted">The export is recorded in the audit log with this filter and the number of rows. Cells that look like spreadsheet formulas are made safe.</span></div></div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Preparing…" data-toast="leads-2026-12-10.csv downloaded">Download CSV</button>` });
const saveViewDialog = dialog({ id: "dlg-view", title: "Save view", desc: "Saves the filter, columns and sort. Each person still sees only the leads they may see.",
  body: `${field({ id: "v-name", label: "Name", req: true, value: "Hot web leads", attrs: "maxlength=60" })}
  <fieldset class="group"><legend>Who can use it</legend><div class="stack" style="gap:var(--s-2)"><label class="row" style="gap:var(--s-2)"><input type="radio" name="v-vis"> Only me</label><label class="row" style="gap:var(--s-2)"><input type="radio" name="v-vis" checked> My team: ${select("v-team", ["Northeast", "Retail accounts"], "Northeast", "aria-label='Team'")}</label><label class="row" style="gap:var(--s-2)"><input type="radio" name="v-vis"> Everyone in the workspace</label></div></fieldset>
  <label class="row" style="gap:var(--s-2)"><input type="checkbox"> Open this view when I open Leads</label>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="View saved">Save view</button>` });
const leadsViews = fullPage({ title: "Leads", nav: "Leads", crumbs: [["Leads"]],
  body: `<div class="page-head"><div><h1>Leads</h1><p>126 leads in this view.</p></div><div class="page-actions"><button class="btn btn-secondary" type="button" onclick="location.href='import.html'">${ic("refresh")}Import</button><button class="btn btn-secondary" type="button" data-open="dlg-export">${ic("external")}Export</button><button class="btn btn-primary" type="button">${ic("plus")}New lead</button></div></div>
${proposedNote("D129, D130 and D134")}
<nav class="tabs" aria-label="Saved views" style="margin-bottom:var(--s-4)">${views.map(([v, b], i) => `<a class="tab" href="#"${i === 2 ? ' aria-current="page"' : ""}>${v}${b}</a>`).join("")}<button class="btn btn-ghost btn-sm" type="button" data-open="dlg-view">${ic("plus")}Save view</button></nav>
<div class="banner banner-warning" style="margin-bottom:var(--s-4)">${ic("alert")}<div class="banner-body"><span class="banner-title">The view Packaging Expo needs attention</span><span class="muted">It filters on the field Trade fair badge ID, which was archived on 9 Dec. Edit the view to remove that condition.</span></div></div>
<div class="toolbar"><div class="input-icon">${ic("search")}<input class="input" placeholder="Search leads" aria-label="Search leads"></div><button class="chip" aria-pressed="true" type="button">Source: Website</button><button class="chip" aria-pressed="true" type="button">Score: 60 or more</button><button class="chip chip-dashed" type="button">${ic("filter")}Add filter</button><span class="spacer"></span><button class="btn btn-ghost btn-sm" type="button">${ic("list")}Columns</button></div>
<div class="panel">${region({ label: "Leads", data: `<div class="table-wrap"><table class="table stackable">${th(["Lead", "Status", "Source", "Score", "Packaging type", "Owner", "Created"])}<tbody>${leadRows}</tbody></table></div>`,
  loading: skelTable(["Lead", "Status", "Source", "Score", "Packaging type", "Owner"], 6),
  empty: emptyState({ icon: "inbox", title: "No leads match this view", body: "Change the filter, or open All leads." }), error: errorState("Leads") })}</div>`,
  dialogs: exportDialog + saveViewDialog });

// ---------------- Import ----------------
const mapRows = [["Full name", "Jordan Ellis · Mei Tanaka", "Name (first and last)", "Suggested"], ["Email", "jordan.ellis@harborline.co", "Email", "Suggested"], ["Tel", "(201) 555-0147", "Phone", "Suggested"], ["Company", "Harborline Freight", "Company name", "Suggested"], ["Product interest", "Cold-chain liners", "Packaging type (custom)", ""], ["Rep", "priya@lanternbay.co", "Owner", "Suggested"], ["Notes", "Met at the expo", "Don’t import", ""]];
const importPage = fullPage({ title: "Import leads", nav: "Leads", crumbs: [["Leads", "leads-views.html"], ["Import"]], wide: "page-work", states: ["Map", "Upload", "Review", "Import"],
  body: `${wizardCss(["upload", "review", "import"])}<style>body[data-state="map"] [data-when="data"]{display:block}</style><div class="page-head"><div><h1>Import leads</h1><p>expo-leads-december.csv · 1,284 rows. Nothing is saved until you confirm.</p></div></div>
${proposedNote("D130")}
<ol class="flow-steps" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:var(--s-5)" aria-label="Import steps">${["Upload", "Map columns", "Review", "Import"].map((t, i) => `<li class="flow-step ${i < 1 ? "done" : i === 1 ? "current" : "todo"}"><span class="flow-mark" aria-hidden="true">${i < 1 ? ic("check", "ico-sm") : i + 1}</span>${t}</li>`).join("")}</ol>
<div data-when="upload"><section class="panel"><div class="panel-body stack">
  <div class="segmented" role="group" aria-label="What to import"><button type="button" aria-pressed="true">Leads</button><button type="button" aria-pressed="false">Contacts</button><button type="button" aria-pressed="false">Companies</button></div>
  <label class="empty" style="border:1px dashed var(--line-strong);border-radius:var(--r-2);cursor:pointer">${ic("external", "ico-lg")}<span class="empty-title">Choose a CSV file or drop it here</span><span class="muted">UTF-8, up to 5 MB and 10,000 rows. The first row must name the columns.</span><input type="file" class="sr-only" accept=".csv"></label>
</div></section></div>
<section data-when="data"><div class="stack" style="gap:var(--s-5)">
  <div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Column in your file", "Example", "Folio field", ""])}<tbody>${mapRows.map(([c, e, f, s]) => `<tr><td><strong style="font-weight:500">${c}</strong></td><td class="muted hide-sm">${e}</td><td>${select("m-" + c, ["Don’t import", "Name (first and last)", "First name", "Last name", "Email", "Phone", "Company name", "Owner", "Source", "Packaging type (custom)", "Monthly volume (custom)"], f, `aria-label="Folio field for ${c}"`)}</td><td>${s ? `<span class="badge badge-info">${s}</span>` : ""}</td></tr>`).join("")}</tbody></table></div></div>
  <div class="pair">${field({ id: "m-owner", label: "Owner when the Rep column is empty", control: select("m-owner", ["Amara Okafor (you)", "Priya Nair", "Tomás Lindqvist", "Hana Kobayashi"], "Amara Okafor (you)") })}${field({ id: "m-source", label: "Source when not in the file", control: select("m-source", ["Packaging Expo 2026", "Event", "Other"], "Packaging Expo 2026") })}</div>
  <label class="row" style="gap:var(--s-2)"><input type="checkbox"> Create companies that don’t exist yet (otherwise the lead is imported without a company)</label>
  <div class="banner banner-success">${ic("check-circle")}<div class="banner-body"><span class="muted">Required fields are mapped: last name, and email or phone.</span></div></div>
  <div class="row" style="justify-content:flex-end;gap:var(--s-2)"><button class="btn btn-ghost" type="button">Cancel import</button><button class="btn btn-primary" type="button" data-pending="Checking 1,284 rows…" data-toast="Check finished">Check rows</button></div>
</div></section>
<section data-when="review"><div class="stack" style="gap:var(--s-5)">
  <div class="panel"><div class="metric-row"><div class="metric"><span class="metric-label">Ready</span><span class="metric-value">1,201</span><span class="metric-foot">Will become leads</span></div><div class="metric"><span class="metric-label">Already in Folio</span><span class="metric-value">64</span><span class="metric-foot">Skipped, nothing changed</span></div><div class="metric"><span class="metric-label">Errors</span><span class="metric-value">19</span><span class="metric-foot">Fix in the file and import again</span></div></div></div>
  <div class="panel"><div class="panel-head"><h2 class="panel-title">Rows that won’t be imported</h2><button class="btn btn-ghost btn-sm" type="button" data-toast="issues.csv downloaded">${ic("external")}Download these rows</button></div><div class="table-wrap"><table class="table stackable">${th(["Row", "Field", "Reason"])}<tbody>
    <tr><td class="tabular">14</td><td>Last name</td><td>Missing. Every lead needs a last name.</td></tr><tr><td class="tabular">88</td><td>Email</td><td>Already a lead: <a href="lead-detail.html">Ruth Abernathy</a></td></tr><tr><td class="tabular">203</td><td>Owner</td><td>marcus@lanternbay.co is deactivated</td></tr><tr><td class="tabular">419</td><td>Phone</td><td>“555-01” is not a valid phone number</td></tr></tbody></table></div></div>
  <div class="row" style="justify-content:flex-end;gap:var(--s-2)"><button class="btn btn-ghost" type="button">Back to mapping</button><button class="btn btn-primary" type="button">Import 1,201 leads</button></div>
</div></section>
<section data-when="import" class="panel"><div class="panel-body stack">
  <h2 class="section-title">Importing 1,201 leads</h2><div class="progress" role="progressbar" aria-valuenow="58" aria-valuemin="0" aria-valuemax="100" aria-label="Import progress"><i style="width:58%"></i></div><p class="muted">700 of 1,201 created. You can leave this page; the import continues and you’ll get a notification.</p>
  <p><a href="leads-views.html">See the leads from this import</a></p>
</div></section>`,
  dialogs: "" });

// ---------------- Reassign records ----------------
const reassign = postSettings({ title: "Reassign records", tab: "settings-members.html", crumbs: [["Members", "settings-members.html"], ["Reassign records"]],
  desc: "Move one member’s records and open tasks to a colleague in one step.",
  body: `${proposedNote("D131")}
<section class="set-section"><header><h2>From and to</h2><p>Marcus Bell was deactivated on 3 Dec. His records stay with him until you move them.</p></header>
  <div class="set-fields"><div class="pair">${field({ id: "r-from", label: "From", control: `<div class="input">${person("MB")}</div>` })}${field({ id: "r-to", label: "To", req: true, control: select("r-to", ["Hana Kobayashi", "Tomás Lindqvist", "Priya Nair"], "Hana Kobayashi"), hint: "Only active members who may own these records." })}</div></div></section>
<section class="set-section"><header><h2>What to move</h2><p>Counts are from a preview; nothing has moved yet.</p></header>
  <div class="stack" style="gap:var(--s-3)">${[["Leads", 23, "open only: New, Contacted, Qualified"], ["Contacts", 41], ["Companies", 12], ["Deals", 9, "open only"], ["Open tasks", 17]].map(([e, n, note]) => `<label class="row" style="gap:var(--s-3)"><input type="checkbox" checked><span class="grow"><strong style="font-weight:500">${e}</strong> <span class="muted">${note ? `(${note})` : ""}</span></span><span class="tabular">${n}</span></label>`).join("")}
  <label class="row" style="gap:var(--s-2)"><input type="checkbox" checked> Move only open leads and open deals</label>
  <div class="row" style="justify-content:flex-end"><button class="btn btn-primary" type="button" data-pending="Moving…" data-toast="102 records moved to Hana Kobayashi">Move 102 records</button></div></div></section>
<section class="set-section set-wide"><div class="toolbar"><h2 class="section-title">Recent reassignments</h2></div><div class="panel"><div class="table-wrap"><table class="table stackable">${th(["From → to", "Started", "Progress", "By"])}<tbody>
  <tr><td>${person("MB", { muted: true })} → ${person("HK")}</td><td class="tabular">10 Dec, 09:12</td><td data-pin><div class="progress" style="width:8rem" role="progressbar" aria-valuenow="64" aria-label="Progress"><i style="width:64%"></i></div><span class="muted" style="font-size:var(--text-sm)">65 of 102 moved</span></td><td>${person("AO", { muted: true })}</td></tr>
  <tr><td>${person("TL", { muted: true })} → ${person("PN")}</td><td class="tabular">2 Nov, 16:40</td><td><span class="badge badge-success">Completed</span> <span class="muted">14 moved, 1 skipped (changed meanwhile)</span></td><td>${person("DR", { muted: true })}</td></tr></tbody></table></div></div></section>`,
  dialogs: "" });

// ---------------- Teams and departments ----------------
const departments = postSettings({ title: "Teams and departments", tab: "settings-departments.html",
  desc: "Teams group members; departments group teams. A role can see records of its own department.",
  body: `${proposedNote("D131")}
<section class="set-section set-wide"><div class="toolbar"><div><h2 class="section-title">Departments</h2><p class="muted" style="font-size:var(--text-sm)">A team belongs to at most one department.</p></div><span class="spacer"></span><button class="btn btn-primary btn-sm" type="button" data-open="dlg-dept">${ic("plus")}New department</button></div>
<div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Department", "Head", "Teams", "Members", ""])}<tbody>
  <tr><td><strong style="font-weight:500">Wholesale</strong></td><td>${person("PN")}</td><td>Northeast</td><td class="tabular">2</td><td style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-dept">Edit</button></td></tr>
  <tr><td><strong style="font-weight:500">Retail</strong></td><td><span class="subtle">No head</span></td><td>Retail accounts</td><td class="tabular">1</td><td style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-dept">Edit</button></td></tr></tbody></table></div></div></section>
<section class="set-section set-wide"><div class="toolbar"><h2 class="section-title">Teams</h2><span class="spacer"></span><button class="btn btn-secondary btn-sm" type="button">${ic("plus")}Create team</button></div>
<div class="panel"><div class="table-wrap"><table class="table stackable">${th(["Team", "Department", "Manager", "Members"])}<tbody>
  <tr><td><strong style="font-weight:500">Northeast</strong></td><td>Wholesale</td><td>${person("PN")}</td><td>${person("TL", { muted: true })}</td></tr>
  <tr><td><strong style="font-weight:500">Retail accounts</strong></td><td>Retail</td><td><span class="subtle">None</span></td><td>${person("HK", { muted: true })}</td></tr></tbody></table></div></div></section>`,
  dialogs: dialog({ id: "dlg-dept", title: "Department", body: `${field({ id: "d-name", label: "Name", req: true, value: "Wholesale", attrs: "maxlength=60" })}${field({ id: "d-head", label: "Head", control: select("d-head", ["No head", "Priya Nair", "Daniel Reyes"], "Priya Nair") })}<fieldset class="group"><legend>Teams</legend><label class="row" style="gap:var(--s-2)"><input type="checkbox" checked> Northeast</label><label class="row" style="gap:var(--s-2)"><input type="checkbox" disabled> Retail accounts <span class="badge badge-outline">In Retail</span></label></fieldset>`, foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="Department saved">Save</button>` }) });

// ---------------- Merge and share (contact) ----------------
const mergeRows = [["Name", "Kwame Mensah", "Kwame A. Mensah", 0], ["Email", "kwame@atlasfreight.com", "k.mensah@atlasfreight.com", 0], ["Phone", "+1 973 555 0110", "Empty", 0], ["Job title", "Head of Procurement", "Procurement", 0], ["Company", "Atlas Freight Partners", "Atlas Freight", 0], ["Lifecycle stage", "Customer", "Prospect", 0], ["Owner", "Hana Kobayashi", "Tomás Lindqvist", 0]];
const mergeDialog = dialog({ id: "dlg-merge", title: "Merge two contacts", size: "dialog-lg", desc: "Choose the record to keep and, for each field that differs, the value to keep.",
  body: `<div class="table-wrap"><table class="table">${th(["Field", "Keep: Kwame Mensah (created 3 Mar)", "Merge in: Kwame A. Mensah (imported 9 Dec)"])}<tbody>${mergeRows.map(([f, a, b]) => `<tr><td>${f}</td><td><label class="row" style="gap:var(--s-2)"><input type="radio" name="mg-${f}" checked> ${a}</label></td><td><label class="row" style="gap:var(--s-2)"><input type="radio" name="mg-${f}" ${b === "Empty" ? "disabled" : ""}> ${b}</label></td></tr>`).join("")}<tr><td>Tags</td><td colspan="2">Both kept: Newsletter, Key account, Sample requested</td></tr></tbody></table></div>
  <div class="banner banner-info" style="margin-top:var(--s-4)">${ic("info")}<div class="banner-body"><span class="banner-title">What moves to Kwame Mensah</span><span class="muted">2 deals, 14 activities, 3 open tasks, 5 emails and 1 file. Kwame A. Mensah is archived as “merged”, and links to it lead here. You can undo for 24 hours.</span></div></div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Merging…" data-toast="Contacts merged. Undo is available for 24 hours.">Merge contacts</button>` });
const shareDialog = dialog({ id: "dlg-share", title: "Share Kwame Mensah", desc: "People you share with can see this contact even if their role would not show it.",
  body: `<div class="pair">${field({ id: "s-who", label: "Member or team", control: select("s-who", ["Tomás Lindqvist", "Northeast (team)", "Priya Nair"], "Tomás Lindqvist") })}${field({ id: "s-acc", label: "Access", control: select("s-acc", ["Can view", "Can edit"], "Can view") })}</div>
  <h3 class="section-title" style="margin-top:var(--s-4)">Shared with</h3><div class="table-wrap"><table class="table">${th(["Who", "Access", "Shared by", ""])}<tbody><tr><td>${person("PN")}</td><td>Can edit</td><td>${person("HK", { muted: true })}</td><td style="text-align:right"><button class="btn btn-ghost btn-sm" type="button" data-toast="Share removed">Remove</button></td></tr></tbody></table></div>
  <p class="muted" style="font-size:var(--text-sm);margin-top:var(--s-3)">Sharing never lets someone archive, reassign, merge or share the contact.</p>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Close</button><button class="btn btn-primary" type="button" data-toast="Shared with Tomás Lindqvist">Share</button>` });
const contactMerge = fullPage({ title: "Kwame Mensah", nav: "Contacts", crumbs: [["Contacts", "contacts.html"], ["Kwame Mensah"]], wide: "page-work",
  body: `<div class="page-head"><div><h1>Kwame Mensah</h1><p>Head of Procurement, Atlas Freight Partners</p></div><div class="page-actions"><button class="btn btn-secondary" type="button" data-open="dlg-share">${ic("users")}Share</button><button class="btn btn-secondary" type="button" data-open="dlg-merge">${ic("convert")}Merge</button></div></div>
${proposedNote("D131")}
<div class="banner banner-info" style="margin-bottom:var(--s-4)">${ic("info")}<div class="banner-body"><span class="banner-title">Possible duplicate: Kwame A. Mensah</span><span class="muted">Same company, similar name, imported on 9 Dec. Merge them so every deal and email sits on one contact.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button" data-open="dlg-merge">Review and merge</button></div></div>
<div class="banner banner-success" style="margin-bottom:var(--s-4)">${ic("check-circle")}<div class="banner-body"><span class="banner-title">Merged Atlas Freight into Atlas Freight Partners</span><span class="muted">7 references moved, 8 Dec, 15:02 by Daniel Reyes.</span></div><div class="banner-actions"><button class="btn btn-ghost btn-sm" type="button" data-toast="Merge undone">Undo</button></div></div>
<section class="panel"><div class="panel-head"><h2 class="panel-title">Details</h2></div><div class="panel-body"><dl class="fields"><div><dt>Email</dt><dd>kwame@atlasfreight.com</dd></div><div><dt>Phone</dt><dd class="tabular">+1 973 555 0110</dd></div><div><dt>Lifecycle stage</dt><dd><span class="badge badge-success">Customer</span></dd></div><div><dt>Owner</dt><dd>${person("HK")}</dd></div><div><dt>Tags</dt><dd><span class="chip">Newsletter</span> <span class="chip">Key account</span></dd></div><div><dt>Shared with</dt><dd>${person("PN")} <span class="muted">can edit</span></dd></div></dl></div></section>`,
  dialogs: mergeDialog + shareDialog });

export const pages = {
  "settings-customization.html": customization, "leads-views.html": leadsViews, "import.html": importPage,
  "settings-reassign.html": reassign, "settings-departments.html": departments, "contact-merge.html": contactMerge,
};
