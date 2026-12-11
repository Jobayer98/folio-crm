// Customers: leads, contacts and companies, each as a list and a detail page, with their create, edit, convert,
// disqualify, filter, reassign and archive dialogs.
import { leads, leadCounts, contacts, companies, sources, members } from "./data.mjs";
import { ic, av, person, leadBadge, region, emptyState, errorState, skelTable, skelList, dialog, field, select, phone, money, emailOrPhone, appPage, fullName } from "./kit.mjs";
import { composer, taskPanel, task, taskDialog } from "./pages-sales.mjs";
import { assignDialog, archiveDialog } from "./shared-dialogs.mjs";

const wbr = (e) => e.replace("@", "@<wbr>");
const contactCell = (r) => r.email ? `<span class="wrap-any">${wbr(r.email)}</span>` : r.phone ? `<span class="tabular nowrap">${r.phone}</span>` : `<span class="subtle">None</span>`;
const owners = ["Amara Okafor (you)", "Daniel Reyes", "Priya Nair", "Tomás Lindqvist", "Hana Kobayashi", "Unassigned"];

const listToolbar = ({ search, extra = "", filterDialog = "dlg-filter" }) => `
<div class="toolbar toolbar-gap">
  <div class="input-icon">${ic("search")}<input class="input" placeholder="${search}" aria-label="${search}"></div>
  <button class="btn btn-secondary btn-sm" type="button">${ic("user")}Owner: anyone${ic("chevron-down", "subtle")}</button>
  ${extra}
  <button class="chip chip-dashed" type="button" data-open="${filterDialog}">${ic("plus")}Add filter</button>
  <span class="spacer"></span>
  <label class="check" style="font-size:var(--text-sm)"><input type="checkbox">Show archived</label>
</div>`;

const pager = (shown, total) => `<div class="table-foot"><span class="tabular">Showing 1 to ${shown} of ${total}</span><span class="pager"><button class="btn btn-ghost btn-sm btn-icon" type="button" aria-label="Previous page" disabled>${ic("chevron-left")}</button><span class="tabular">Page 1 of ${Math.ceil(total / 25)}</span><button class="btn btn-ghost btn-sm btn-icon" type="button" aria-label="Next page">${ic("chevron-right")}</button></span></div>`;

const filterDialog = (entity, rows) => dialog({
  id: "dlg-filter", title: `Filter ${entity}`, size: "dialog-lg", desc: "Filters are kept in the address, so you can share the link.",
  body: `<div class="filter-group">
    ${rows.map((r, i) => `<div class="filter-row"><span class="join">${i === 0 ? "Where" : "and"}</span>${select("f" + i + "a", r[0], r[0][r[1]], `aria-label="Field ${i + 1}"`)}${select("f" + i + "b", r[2], r[2][0], `aria-label="Condition ${i + 1}"`)}${r[3]}<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove condition ${i + 1}">${ic("x")}</button></div>`).join("")}
    <div class="filter-group" style="background:var(--surface)">
      <div class="filter-row"><span class="join">and any of</span>${select("fg1", ["Owner"], "Owner", 'aria-label="Group field 1"')}${select("fg1b", ["is"], "is", 'aria-label="Group condition 1"')}${select("fg1c", ["Tomás Lindqvist", "Hana Kobayashi"], "Tomás Lindqvist", 'aria-label="Group value 1"')}<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove group condition 1">${ic("x")}</button></div>
      <div class="filter-row"><span class="join">or</span>${select("fg2", ["Owner"], "Owner", 'aria-label="Group field 2"')}${select("fg2b", ["is"], "is", 'aria-label="Group condition 2"')}${select("fg2c", ["Tomás Lindqvist", "Hana Kobayashi"], "Hana Kobayashi", 'aria-label="Group value 2"')}<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Remove group condition 2">${ic("x")}</button></div>
    </div>
    <div class="row"><button class="btn btn-ghost btn-sm" type="button">${ic("plus")}Add condition</button><button class="btn btn-ghost btn-sm" type="button">${ic("plus")}Add group</button></div>
  </div>
  <p class="hint">Groups can be nested up to three levels deep.</p>`,
  foot: `<button class="btn btn-ghost" type="button" data-close style="margin-right:auto">Clear</button><button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-toast="Filters applied">Apply filters</button>`,
});

const dupPanel = (lines) => `<div class="banner banner-info">${ic("info")}<div class="banner-body"><span class="banner-title">Possible duplicates</span>${lines.map((l) => `<span class="muted">${l} <a href="#" target="_blank" rel="noopener">Open in a new tab${ic("external", "ico-sm")}</a></span>`).join("")}</div></div>`;

// ---------------- Leads ----------------
const leadRows = leads.map((l) => `<tr><td><div class="cell-primary"><a href="lead-detail.html">${fullName(l)}</a><span>${l.company || "No company"}</span></div></td><td data-pin>${leadBadge(l.status)}</td><td class="nowrap hide-sm">${l.source}</td><td>${contactCell(l)}</td><td>${person(l.owner)}</td><td class="num muted nowrap hide-sm">${l.created}</td></tr>`).join("");

const newLead = dialog({ id: "dlg-new-lead", title: "New lead", size: "dialog-lg",
  body: `<p class="hint">Fields marked <span class="req" aria-hidden="true">*</span> are required.</p>
  <div class="pair">${field({ id: "nl-first", label: "First name", value: "Ruth" })}${field({ id: "nl-last", label: "Last name", req: true, value: "Abernathy" })}</div>
  ${field({ id: "nl-co", label: "Company name", hint: "Optional. Leave empty for a person buying for themselves.", value: "Greenleaf Grocers" })}
  ${emailOrPhone("nl", "ruth.abernathy@greenleafgrocers.com")}
  ${dupPanel(["A lead with this email exists: Ruth Abernathy, New, owned by Hana Kobayashi."])}
  <div class="pair">${field({ id: "nl-src", label: "Source", control: select("nl-src", ["Not set", ...sources], "Website") })}${field({ id: "nl-owner", label: "Owner", control: select("nl-owner", owners, "Amara Okafor (you)") })}</div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Creating…" data-toast="Lead created">Create lead</button>` });

const leadsPage = appPage({ title: "Leads", nav: "Leads", crumbs: [["Customers", "leads.html"], ["Leads"]],
  body: `
<div class="page-head"><div><h1>Leads</h1><p>People and businesses you have not qualified yet.</p></div>
<div class="page-actions"><button class="btn btn-primary" type="button" data-open="dlg-new-lead">${ic("plus")}New lead</button></div></div>
${listToolbar({ search: "Search name, company, email, phone", extra: `<button class="btn btn-secondary btn-sm" type="button">${ic("globe")}Source: any${ic("chevron-down", "subtle")}</button>`, filterDialog: "dlg-filter" })}
<div class="panel">
  <div class="tabs" role="tablist" style="padding:0 var(--s-4)">${Object.entries(leadCounts).map(([k, v], i) => `<button class="tab" role="tab" aria-selected="${i === 0}" type="button">${k} <span class="count">${v}</span></button>`).join("")}</div>
  ${region({ label: "Leads",
    data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Name</th><th scope="col">Status</th><th scope="col">Source</th><th scope="col">Email or phone</th><th scope="col">Owner</th><th scope="col" aria-sort="descending"><button class="sort" type="button">Created${ic("chevron-down", "ico-sm")}</button></th></tr></thead><tbody>${leadRows}</tbody></table></div>${pager(10, 128)}`,
    loading: skelTable(["Name", "Status", "Source", "Email or phone", "Owner", "Created"]),
    empty: emptyState({ icon: "inbox", title: "No leads yet", body: "Leads are people or businesses who might buy. Add the first one, then qualify or disqualify it as you learn more.", action: `<button class="btn btn-primary btn-sm" type="button" data-open="dlg-new-lead">${ic("plus")}New lead</button>` }),
    error: errorState("Leads") })}
</div>`,
  dialogs: newLead + filterDialog("leads", [[["Status", "Source", "Created", "Owner"], 1, ["is", "is not"], select("f0c", sources, "Event", 'aria-label="Value 1"')], [["Status", "Source", "Created", "Owner"], 2, ["after", "before", "between"], `<input class="input tabular" type="date" value="2026-11-01" aria-label="Value 2">`]]) });

// ---------------- Lead detail ----------------
const convertDialog = dialog({ id: "dlg-convert", title: "Convert Owen Pritchard", size: "dialog-lg",
  desc: "Creates or links a contact and company, and can open a deal. The lead becomes read-only with links to what it created.",
  body: `
  <div class="convert-step"><h3>${ic("user")}Contact</h3>
    <div class="option-cards">
      <label class="option-card"><input class="radio-in" type="radio" name="cv-contact" checked><span class="grow"><strong>Create a new contact</strong><span>Owen Pritchard, owen@summitridgebrewing.com, +1 845 555 0163</span></span></label>
      <label class="option-card"><input class="radio-in" type="radio" name="cv-contact"><span class="grow"><strong>Use an existing contact</strong><span>Search the contacts you can see</span></span></label>
    </div></div>
  <div class="convert-step"><h3>${ic("building")}Company</h3>
    <div class="option-cards">
      <label class="option-card"><input type="radio" name="cv-co" checked><span class="grow"><strong>Create a new company</strong><span>Summit Ridge Brewing</span></span></label>
      <label class="option-card"><input type="radio" name="cv-co"><span class="grow"><strong>Use an existing company</strong><span>Search active companies you can see</span></span></label>
      <label class="option-card"><input type="radio" name="cv-co"><span class="grow"><strong>No company</strong><span>The contact is a person buying for themselves</span></span></label>
    </div></div>
  <div class="convert-step"><h3>${ic("kanban")}Deal</h3><p class="hint hint-tight">Optional.</p>
    <label class="check"><input type="checkbox" checked>Create a deal</label>
    ${field({ id: "cv-title", label: "Deal title", req: true, value: "Six-pack carriers, spring release" })}
    <div class="pair">${field({ id: "cv-amt", label: "Amount", req: true, control: money("cv-amt", "14,800.00") })}${field({ id: "cv-stage", label: "Stage", req: true, control: select("cv-stage", ["New business: New, 10%", "New business: Qualified, 25%", "New business: Proposal, 50%", "New business: Negotiation, 75%"], "New business: Qualified, 25%") })}</div>
  </div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Converting…" data-toast="Lead converted">${ic("convert")}Convert lead</button>` });

const disqualify = dialog({ id: "dlg-disqualify", title: "Disqualify Owen Pritchard?",
  body: `<p>A disqualified lead can no longer be edited, assigned or converted. The reason is shown on the lead.</p>
  <div class="field"><label class="label" for="dq-r">Reason<span class="req" aria-hidden="true">*</span></label><textarea class="textarea" id="dq-r" maxlength="500" required placeholder="For example No budget until Q3 2027"></textarea><span class="counter tabular">0 / 500</span></div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-danger" type="button" data-close data-pending="Saving…" data-toast="Lead disqualified">Disqualify lead</button>` });

const editLead = dialog({ id: "dlg-edit", title: "Edit lead", size: "dialog-lg",
  body: `<div class="pair">${field({ id: "el-first", label: "First name", value: "Owen" })}${field({ id: "el-last", label: "Last name", req: true, value: "Pritchard" })}</div>
  ${field({ id: "el-co", label: "Company name", value: "Summit Ridge Brewing" })}
  ${emailOrPhone("el", "owen@summitridgebrewing.com", "845 555 0163")}
  ${field({ id: "el-src", label: "Source", control: select("el-src", ["Not set", ...sources], "Event") })}
  <div class="banner banner-danger">${ic("alert")}<div class="banner-body"><span class="banner-title">This lead changed while you were editing</span><span class="muted">Tomás Lindqvist updated the phone number. Reload to see it; your changes are kept below.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button">${ic("refresh")}Reload</button></div></div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Lead saved">Save changes</button>` });

const leadTimeline = `<div class="timeline">
  <div class="tl-item"><span class="tl-icon">${ic("calendar")}</span><div><div class="tl-head"><strong>Meeting</strong><span>Tasting room visit, Beacon</span></div><div class="tl-meta">Tomás Lindqvist, 7 Dec 2026, 1:00 PM EST</div><p class="tl-desc">Owen is launching a spring IPA in four-packs and six-packs. Current carriers tear in the cold room. Wants samples of a wet-strength carrier and a quote for 40,000 units.</p></div></div>
  <div class="tl-item"><span class="tl-icon">${ic("phone")}</span><div><div class="tl-head"><strong>Call</strong><span>Intro call after the Hudson Valley trade show</span></div><div class="tl-meta">Tomás Lindqvist, 2 Dec 2026, 10:30 AM EST</div></div></div>
  <div class="tl-item"><span class="tl-icon">${ic("note")}</span><div><div class="tl-head"><strong>Note</strong><span>Met at the Hudson Valley Craft Beverage Expo</span></div><div class="tl-meta">Tomás Lindqvist, 1 Dec 2026, 6:12 PM EST</div></div></div>
</div>`;

const recordTimeline = (tl, key) => `<section class="panel"><div class="panel-head"><h2 class="panel-title">Timeline</h2></div>${composer(key)}
${region({ label: "Timeline", data: `<div class="panel-body">${tl}</div>`, loading: skelList(4), empty: emptyState({ icon: "history", title: "No activity yet", body: "Log the first call or note." }), error: errorState("Timeline") })}</section>`;

const leadDetail = appPage({ title: "Owen Pritchard", nav: "Leads", crumbs: [["Leads", "leads.html"], ["Owen Pritchard"]],
  body: `
<div class="page-head" style="align-items:flex-start">
  <div><div class="head-title"><h1 class="record-name">Owen Pritchard</h1>${leadBadge("Qualified")}</div>
  <div class="head-meta"><span>${ic("building")}Summit Ridge Brewing</span><span>${person("TL")}</span><span>${ic("globe")}Event</span><span class="tabular">Created 1 Dec 2026</span></div></div>
  <div class="page-actions">
    <button class="btn btn-secondary" type="button" data-open="dlg-edit">${ic("pencil")}Edit</button>
    <div class="ws-anchor"><button class="btn btn-secondary btn-icon" type="button" aria-label="More actions" data-menu="lead-more" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button>
      <div class="menu" id="lead-more" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20">
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-assign">${ic("user-plus")}Reassign owner</button>
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-archive">${ic("archive")}Archive lead</button>
        <div class="menu-sep"></div>
        <button class="menu-item danger" role="menuitem" type="button" data-open="dlg-disqualify">${ic("x-circle")}Disqualify…</button>
      </div></div>
    <button class="btn btn-primary" type="button" data-open="dlg-convert">${ic("convert")}Convert lead</button>
  </div>
</div>
<div class="record">
  <div class="record-summary">
    <section class="panel"><div class="panel-head"><h2 class="panel-title">Status</h2></div>
      <div class="panel-body stack" style="gap:var(--s-3)">
        <p class="muted" style="font-size:var(--text-sm)">Qualified on 7 Dec. Next steps allowed from here:</p>
        <div class="status-steps">
          <button class="btn btn-secondary btn-sm" type="button" data-toast="Status corrected to Contacted" data-undo>${ic("undo")}Back to Contacted</button>
          <button class="btn btn-secondary btn-sm" type="button" data-open="dlg-disqualify">Disqualify…</button>
        </div>
        <p class="hint">Converting is the way forward from Qualified.</p>
      </div></section>
    <section class="panel"><div class="panel-head"><h2 class="panel-title">Details</h2><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-edit">Edit</button></div>
      <div class="panel-body"><dl class="fields">
        <div><dt>First name</dt><dd>Owen</dd></div><div><dt>Last name</dt><dd>Pritchard</dd></div>
        <div><dt>Company name</dt><dd>Summit Ridge Brewing</dd></div>
        <div><dt>Email</dt><dd><a href="mailto:owen@summitridgebrewing.com">owen@<wbr>summitridgebrewing.com</a></dd></div>
        <div><dt>Phone</dt><dd class="tabular">+1 845 555 0163</dd></div>
        <div><dt>Source</dt><dd>Event</dd></div>
        <div><dt>Owner</dt><dd>${person("TL")}</dd></div>
      </dl></div></section>
  </div>
  <div class="record-main">${recordTimeline(leadTimeline, "lead")}</div>
  <div class="record-rail">
    ${taskPanel(task({ title: "Send wet-strength carrier samples", due: "11 Dec, 3:00 PM EST", priority: "High", who: "TL" }) + task({ title: "Quote 40,000 six-pack carriers", due: "14 Dec, 12:00 PM EST", priority: "Normal", who: "TL" }))}
    <section class="panel"><div class="panel-head"><h2 class="panel-title">Possible duplicates</h2></div>
      <div class="panel-body"><p class="muted" style="font-size:var(--text-sm)">No other lead or contact has this email or phone.</p></div></section>
    <section class="panel"><div class="panel-head"><h2 class="panel-title">Other lead states</h2></div>
      <div class="panel-body stack" style="gap:var(--s-3)">
        <div class="banner banner-success">${ic("check-circle")}<div class="banner-body"><span class="banner-title">Converted on 2 Dec 2026</span><span class="muted">Now <a href="contact-detail.html">Sofia Marchetti</a> at <a href="company-detail.html">Oro Bakery Co.</a> with the deal <a href="deal-detail.html">Wholesale bread boxes, 2027</a>.</span></div></div>
        <div class="banner">${ic("x-circle", "subtle")}<div class="banner-body"><span class="banner-title">Disqualified</span><span class="muted">No budget until Q3 2027.</span></div></div>
        <div class="banner banner-warning">${ic("archive")}<div class="banner-body"><span class="banner-title">This lead is archived</span><span class="muted">Restore it to convert it.</span></div><div class="banner-actions"><button class="btn btn-secondary btn-sm" type="button" data-toast="Lead restored">Restore</button></div></div>
        <p class="hint">These banners replace the status panel on converted, disqualified and archived leads.</p>
      </div></section>
  </div>
</div>`,
  dialogs: convertDialog + disqualify + editLead + assignDialog("Owen Pritchard", "Tomás Lindqvist") + archiveDialog({ what: "lead", name: "Owen Pritchard", effect: "The lead leaves the Leads list and lead reports. Its activities and tasks are kept." }) + taskDialog("Owen Pritchard") });

// ---------------- Contacts ----------------
const contactRows = contacts.map((c) => `<tr><td><div class="cell-primary"><a href="contact-detail.html">${fullName(c)}</a><span>${c.title || "No job title"}</span></div></td><td class="wrap-any">${c.email ? wbr(c.email) : '<span class="subtle">No email</span>'}</td><td class="tabular nowrap hide-sm">${c.phone || '<span class="subtle">No phone</span>'}</td><td>${c.restricted ? `<span class="person subtle">${ic("lock", "ico-sm")}Restricted company</span>` : c.company ? `<a class="link-quiet" href="company-detail.html">${c.company}</a>` : '<span class="subtle">No company</span>'}</td><td class="hide-sm">${person(c.owner)}</td></tr>`).join("");

const newContact = dialog({ id: "dlg-new-contact", title: "New contact", size: "dialog-lg",
  body: `<p class="hint">Fields marked <span class="req" aria-hidden="true">*</span> are required.</p>
  <div class="pair">${field({ id: "nc-first", label: "First name" })}${field({ id: "nc-last", label: "Last name", req: true })}</div>
  ${emailOrPhone("nc")}
  ${field({ id: "nc-job", label: "Job title" })}
  ${field({ id: "nc-co", label: "Company", control: `<div class="input-icon">${ic("search")}<input class="input" id="nc-co" role="combobox" aria-expanded="false" placeholder="Search active companies you can see"></div>` })}
  ${field({ id: "nc-owner", label: "Owner", control: select("nc-owner", owners, "Amara Okafor (you)") })}`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Creating…" data-toast="Contact created">Create contact</button>` });

const contactsPage = appPage({ title: "Contacts", nav: "Contacts", crumbs: [["Customers", "contacts.html"], ["Contacts"]],
  body: `
<div class="page-head"><div><h1>Contacts</h1><p>The people you sell to, linked to their companies.</p></div>
<div class="page-actions"><button class="btn btn-primary" type="button" data-open="dlg-new-contact">${ic("plus")}New contact</button></div></div>
${listToolbar({ search: "Search name, email or phone", extra: `<button class="btn btn-secondary btn-sm" type="button">${ic("building")}Company: any${ic("chevron-down", "subtle")}</button>` })}
<div class="panel">${region({ label: "Contacts",
  data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col" aria-sort="ascending"><button class="sort" type="button">Name${ic("chevron-down", "ico-sm")}</button></th><th scope="col">Email</th><th scope="col">Phone</th><th scope="col">Company</th><th scope="col">Owner</th></tr></thead><tbody>${contactRows}</tbody></table></div>${pager(8, 214)}`,
  loading: skelTable(["Name", "Email", "Phone", "Company", "Owner"]),
  empty: emptyState({ icon: "users", title: "No contacts yet", body: "Add the people you talk to, or convert a qualified lead to create one.", action: `<button class="btn btn-primary btn-sm" type="button" data-open="dlg-new-contact">${ic("plus")}New contact</button>` }),
  error: errorState("Contacts") })}</div>`,
  dialogs: newContact + filterDialog("contacts", [[["Company", "Job title", "Owner", "Created"], 0, ["is", "is not", "is empty"], select("f0c", ["Atlas Freight Partners", "Oro Bakery Co.", "Greenleaf Grocers"], "Atlas Freight Partners", 'aria-label="Value 1"')]]) });

// ---------------- Contact detail ----------------
const contactDetail = appPage({ title: "Kwame Mensah", nav: "Contacts", crumbs: [["Contacts", "contacts.html"], ["Kwame Mensah"]],
  body: `
<div class="page-head" style="align-items:flex-start">
  <div><div class="head-title">${av("KM", "avatar-lg")}<h1 class="record-name">Kwame Mensah</h1></div>
  <div class="head-meta"><span>Head of Procurement at <a href="company-detail.html">Atlas Freight Partners</a></span><span>${person("TL")}</span></div></div>
  <div class="page-actions">
    <button class="btn btn-secondary" type="button" data-open="dlg-edit">${ic("pencil")}Edit</button>
    <div class="ws-anchor"><button class="btn btn-secondary btn-icon" type="button" aria-label="More actions" data-menu="c-more" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button>
      <div class="menu" id="c-more" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20">
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-assign">${ic("user-plus")}Reassign owner</button>
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-archive">${ic("archive")}Archive contact</button>
      </div></div>
    <button class="btn btn-primary" type="button" data-open="dlg-task">${ic("plus")}Add task</button>
  </div>
</div>
<div class="record">
  <div class="record-summary"><section class="panel"><div class="panel-head"><h2 class="panel-title">Details</h2><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-edit">Edit</button></div>
    <div class="panel-body"><dl class="fields">
      <div><dt>Email</dt><dd><a href="mailto:kwame.mensah@atlasfreight.com">kwame.mensah@<wbr>atlasfreight.com</a></dd></div>
      <div><dt>Phone</dt><dd class="tabular">+1 973 555 0148</dd></div>
      <div><dt>Job title</dt><dd>Head of Procurement</dd></div>
      <div><dt>Company</dt><dd><a href="company-detail.html">Atlas Freight Partners</a></dd></div>
      <div><dt>Owner</dt><dd>${person("TL")}</dd></div>
      <div><dt>Created</dt><dd class="tabular">4 Nov 2026, from lead</dd></div>
    </dl></div></section></div>
  <div class="record-main">${recordTimeline(`<div class="timeline">
    <div class="tl-item"><span class="tl-icon">${ic("phone")}</span><div><div class="tl-head"><strong>Call</strong><span>Pricing follow-up with Kwame</span></div><div class="tl-meta">Tomás Lindqvist, 8 Dec 2026, 2:30 PM EST, on <a href="deal-detail.html">Cold-chain packaging pilot</a></div></div></div>
    <div class="tl-item"><span class="tl-icon">${ic("mail")}</span><div><div class="tl-head"><strong>Email</strong><span>Asked for the pallet wrap spec sheet</span></div><div class="tl-meta">Tomás Lindqvist, 1 Dec 2026, 8:55 AM EST</div></div></div>
    <div class="tl-item"><span class="tl-icon">${ic("note")}</span><div><div class="tl-head"><strong>Note</strong><span>Referred by Oro Bakery</span><span class="badge badge-outline">From lead</span></div><div class="tl-meta">Tomás Lindqvist, 4 Nov 2026, 4:45 PM EST</div></div></div></div>`, "contact")}</div>
  <div class="record-rail">
    <section class="panel"><div class="panel-head"><h2 class="panel-title">Deals</h2></div><div class="related">
      <div class="related-item"><div class="grow"><a class="link-quiet" href="deal-detail.html">Cold-chain packaging pilot</a><span>Proposal, $42,750, primary contact</span></div></div>
      <div class="related-item"><div class="grow"><a class="link-quiet" href="deal-detail.html">Pallet wrap contract</a><span>Qualified, $15,900</span></div></div>
      <div class="related-item"><div class="grow"><a class="link-quiet" href="deal-detail.html">Freezer liner restock</a><span>Won 28 Nov, $7,350</span></div>${ic("check-circle", "subtle")}</div>
    </div></section>
    ${taskPanel(task({ title: "Send cold-chain pilot contract", due: "9 Dec, 5:00 PM EST", overdue: true, priority: "High", who: "TL" }))}
  </div>
</div>`,
  dialogs: taskDialog("Kwame Mensah") + assignDialog("Kwame Mensah", "Tomás Lindqvist") + archiveDialog({ what: "contact", name: "Kwame Mensah", effect: "The contact leaves the Contacts list. Deals keep their link to it." }) + dialog({ id: "dlg-edit", title: "Edit contact", size: "dialog-lg",
    body: `<div class="pair">${field({ id: "ec-first", label: "First name", value: "Kwame" })}${field({ id: "ec-last", label: "Last name", req: true, value: "Mensah" })}</div>${emailOrPhone("ec", "kwame.mensah@atlasfreight.com", "973 555 0148")}${field({ id: "ec-job", label: "Job title", value: "Head of Procurement" })}${field({ id: "ec-co", label: "Company", control: `<div class="input-icon">${ic("search")}<input class="input" id="ec-co" role="combobox" aria-expanded="false" value="Atlas Freight Partners"></div>` })}`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Contact saved">Save changes</button>` }) });

// ---------------- Companies ----------------
const companyRows = companies.map((c) => `<tr><td><div class="cell-primary"><a href="company-detail.html">${c.name}</a><span>${c.industry}</span></div></td><td class="wrap-any hide-sm">${c.domain}</td><td class="num hide-sm">${c.contacts}</td><td class="num hide-sm">${c.openDeals}</td><td class="show-sm">${c.contacts} ${c.contacts === 1 ? "contact" : "contacts"}, ${c.openDeals} open ${c.openDeals === 1 ? "deal" : "deals"}</td><td>${person(c.owner)}</td><td class="num muted nowrap hide-sm">${c.updated}</td></tr>`).join("");

const newCompany = dialog({ id: "dlg-new-company", title: "New company", size: "dialog-lg",
  body: `<p class="hint">Fields marked <span class="req" aria-hidden="true">*</span> are required.</p>
  ${field({ id: "nco-name", label: "Name", req: true, value: "Summit Ridge Brewing" })}
  <div class="pair">${field({ id: "nco-domain", label: "Domain", value: "summitridgebrewing.com" })}${field({ id: "nco-web", label: "Website", ph: "https://" })}</div>
  ${dupPanel(["A company with this domain may exist: Summit Ridge Brewing Co., owned by Tomás Lindqvist."])}
  <div class="pair">${field({ id: "nco-ind", label: "Industry", ph: "For example Food production" })}<div class="field"><label class="label" for="nco-ph">Phone</label>${phone("nco-ph")}</div></div>
  <div class="field"><label class="label" for="nco-addr">Address</label><textarea class="textarea" id="nco-addr" rows="2"></textarea></div>
  ${field({ id: "nco-owner", label: "Owner", control: select("nco-owner", owners, "Amara Okafor (you)") })}`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Creating…" data-toast="Company created">Create company</button>` });

const companiesPage = appPage({ title: "Companies", nav: "Companies", crumbs: [["Customers", "companies.html"], ["Companies"]],
  body: `
<div class="page-head"><div><h1>Companies</h1><p>The businesses your contacts and deals belong to.</p></div>
<div class="page-actions"><button class="btn btn-primary" type="button" data-open="dlg-new-company">${ic("plus")}New company</button></div></div>
${listToolbar({ search: "Search name or domain" })}
<div class="panel">${region({ label: "Companies",
  data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col" aria-sort="ascending"><button class="sort" type="button">Name${ic("chevron-down", "ico-sm")}</button></th><th scope="col">Domain</th><th scope="col" class="num">Contacts</th><th scope="col" class="num">Open deals</th><th scope="col">Owner</th><th scope="col">Updated</th></tr></thead><tbody>${companyRows}</tbody></table></div>${pager(8, 87)}`,
  loading: skelTable(["Name", "Domain", "Contacts", "Open deals", "Owner", "Updated"]),
  empty: emptyState({ icon: "building", title: "No companies yet", body: "Add the businesses you work with, so contacts and deals can be grouped under them.", action: `<button class="btn btn-primary btn-sm" type="button" data-open="dlg-new-company">${ic("plus")}New company</button>` }),
  error: errorState("Companies") })}</div>`,
  dialogs: newCompany + filterDialog("companies", [[["Industry", "Owner", "Updated"], 0, ["is", "contains"], `<input class="input" value="Logistics" aria-label="Value 1">`]]) });

// ---------------- Company detail ----------------
const companyDetail = appPage({ title: "Atlas Freight Partners", nav: "Companies", crumbs: [["Companies", "companies.html"], ["Atlas Freight Partners"]],
  body: `
<div class="page-head" style="align-items:flex-start">
  <div><div class="head-title"><span class="ws-mark" style="width:2.75rem;height:2.75rem;background:var(--ink-2)" aria-hidden="true">AF</span><h1 class="record-name">Atlas Freight Partners</h1></div>
  <div class="head-meta"><span>${ic("globe")}<a href="https://atlasfreight.com" rel="noopener">atlasfreight.com</a></span><span>Logistics</span><span>${person("TL")}</span></div></div>
  <div class="page-actions">
    <button class="btn btn-secondary" type="button" data-open="dlg-edit">${ic("pencil")}Edit</button>
    <div class="ws-anchor"><button class="btn btn-secondary btn-icon" type="button" aria-label="More actions" data-menu="co-more" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button>
      <div class="menu" id="co-more" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20">
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-assign">${ic("user-plus")}Reassign owner</button>
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-archive">${ic("archive")}Archive company</button>
      </div></div>
    <button class="btn btn-primary" type="button" data-open="dlg-new-contact">${ic("plus")}Add contact</button>
  </div>
</div>
<div class="record">
  <div class="record-summary"><section class="panel"><div class="panel-head"><h2 class="panel-title">Details</h2><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-edit">Edit</button></div>
    <div class="panel-body"><dl class="fields">
      <div><dt>Domain</dt><dd>atlasfreight.com</dd></div>
      <div><dt>Website</dt><dd><a href="https://atlasfreight.com" rel="noopener">https://atlasfreight.com</a></dd></div>
      <div><dt>Industry</dt><dd>Logistics</dd></div>
      <div><dt>Phone</dt><dd class="tabular">+1 973 555 0100</dd></div>
      <div><dt>Address</dt><dd>410 Doremus Avenue<br>Newark, NJ 07105</dd></div>
      <div><dt>Owner</dt><dd>${person("TL")}</dd></div>
    </dl></div></section></div>
  <div class="record-main"><section class="panel">
    <div class="tabs" role="tablist" data-tabs style="padding:0 var(--s-4)">
      <button class="tab" role="tab" aria-selected="true" aria-controls="cp-tl" type="button">Timeline</button>
      <button class="tab" role="tab" aria-selected="false" aria-controls="cp-ct" type="button" tabindex="-1">Contacts <span class="count">3</span></button>
      <button class="tab" role="tab" aria-selected="false" aria-controls="cp-dl" type="button" tabindex="-1">Deals <span class="count">3</span></button>
    </div>
    <div id="cp-tl" role="tabpanel">${composer("company")}<div class="panel-body"><div class="timeline">
      <div class="tl-item"><span class="tl-icon">${ic("calendar")}</span><div><div class="tl-head"><strong>Meeting</strong><span>Quarterly review with procurement</span></div><div class="tl-meta">Priya Nair, 2 Dec 2026, 11:00 AM EST</div></div></div>
      <div class="tl-item"><span class="tl-icon">${ic("phone")}</span><div><div class="tl-head"><strong>Call</strong><span>Accounts payable: net-45 terms confirmed</span></div><div class="tl-meta">Priya Nair, 18 Nov 2026, 3:20 PM EST</div></div></div>
    </div></div></div>
    <div id="cp-ct" role="tabpanel" hidden><div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Phone</th></tr></thead><tbody>${contacts.filter((c) => c.company === "Atlas Freight Partners").map((c) => `<tr><td><div class="cell-primary"><a href="contact-detail.html">${fullName(c)}</a><span>${c.title}</span></div></td><td class="wrap-any">${wbr(c.email)}</td><td class="tabular nowrap">${c.phone || '<span class="subtle">No phone</span>'}</td></tr>`).join("")}</tbody></table></div><p class="hint" style="padding:var(--s-3) var(--s-4)">Only contacts you can see are listed.</p></div>
    <div id="cp-dl" role="tabpanel" hidden><div class="table-wrap"><table class="table"><thead><tr><th scope="col">Deal</th><th scope="col">Stage</th><th scope="col" class="num">Amount</th></tr></thead><tbody>
      <tr><td><a class="link-quiet" href="deal-detail.html">Cold-chain packaging pilot</a></td><td><span class="badge">Proposal</span></td><td class="num">$42,750</td></tr>
      <tr><td><a class="link-quiet" href="deal-detail.html">Pallet wrap contract</a></td><td><span class="badge">Qualified</span></td><td class="num">$15,900</td></tr>
      <tr><td><a class="link-quiet" href="deal-detail.html">Freezer liner restock</a></td><td><span class="badge badge-success">${ic("check-circle")}Won</span></td><td class="num">$7,350</td></tr>
    </tbody></table></div></div>
  </section></div>
  <div class="record-rail">
    <section class="panel"><div class="panel-head"><h2 class="panel-title">At a glance</h2></div><dl class="deal-figures" style="margin:0;border-top:0">
      <div><dt>Open deals</dt><dd>$58,650</dd></div><div><dt>Won this year</dt><dd>$7,350</dd></div></dl></section>
    ${taskPanel(task({ title: "Renew net-45 terms paperwork", due: "18 Dec, 10:00 AM EST", who: "PN" }))}
  </div>
</div>`,
  dialogs: newContact + taskDialog("Atlas Freight Partners") + assignDialog("Atlas Freight Partners", "Tomás Lindqvist") + archiveDialog({ what: "company", name: "Atlas Freight Partners", effect: "Its 3 contacts stay linked to it, and its deals keep the company name." }) + dialog({ id: "dlg-edit", title: "Edit company", size: "dialog-lg",
    body: `${field({ id: "eco-name", label: "Name", req: true, value: "Atlas Freight Partners" })}<div class="pair">${field({ id: "eco-d", label: "Domain", value: "atlasfreight.com" })}${field({ id: "eco-w", label: "Website", value: "https://atlasfreight.com" })}</div><div class="pair">${field({ id: "eco-i", label: "Industry", value: "Logistics" })}<div class="field"><label class="label" for="eco-p">Phone</label>${phone("eco-p", "973 555 0100")}</div></div><div class="field"><label class="label" for="eco-a">Address</label><textarea class="textarea" id="eco-a" rows="2">410 Doremus Avenue
Newark, NJ 07105</textarea></div>`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Company saved">Save changes</button>` }) });

export const pages = {
  "leads.html": leadsPage, "lead-detail.html": leadDetail,
  "contacts.html": contactsPage, "contact-detail.html": contactDetail,
  "companies.html": companiesPage, "company-detail.html": companyDetail,
};
