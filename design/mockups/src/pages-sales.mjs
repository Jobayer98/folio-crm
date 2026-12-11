// Sales: deals board (with list view) and deal detail, plus the new deal, won, lost, reopen and task dialogs.
import { deals, stages, members, usd, pipelines } from "./data.mjs";
import { assignDialog, archiveDialog } from "./shared-dialogs.mjs";
import { ic, av, person, region, emptyState, errorState, skelTable, skelList, dialog, field, select, money, appPage, prio } from "./kit.mjs";

const card = (d) => `
<article class="deal-card" draggable="${d.s === "Won" || d.s === "Lost" ? "false" : "true"}" data-amount="${d.a}">
  <div class="deal-top"><a class="deal-title" href="deal-detail.html">${d.t}</a>
    <button class="btn btn-ghost btn-icon btn-sm card-menu" type="button" aria-label="Actions for ${d.t}" data-menu="m-${slug(d.t)}" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button></div>
  <div class="menu card-pop" id="m-${slug(d.t)}" role="menu" hidden>
    ${d.s === "Won" || d.s === "Lost"
      ? `<button class="menu-item" role="menuitem" type="button" data-open="dlg-reopen">${ic("undo")}Reopen…</button>`
      : `<div class="menu-label">Move to</div>${stages.filter((s) => s.cat === "Open" && s.name !== d.s).map((s) => `<button class="menu-item" role="menuitem" type="button" data-toast="Deal moved to ${s.name}" data-undo>${s.name}<span class="subtle tabular" style="margin-left:auto">${s.p}%</span></button>`).join("")}
         <div class="menu-sep"></div><button class="menu-item" role="menuitem" type="button" data-open="dlg-won">${ic("check-circle")}Mark as won…</button><button class="menu-item" role="menuitem" type="button" data-open="dlg-lost">${ic("x-circle")}Mark as lost…</button>`}
  </div>
  <span class="deal-company">${d.c}</span>
  <div class="deal-foot"><span class="deal-amount">${usd(d.a)}</span>${d.s === "Lost" ? `<span class="deal-date">${d.d}</span>` : d.s === "Won" ? `<span class="deal-date">${ic("check", "ico-sm")}${d.d}</span>` : `<span class="deal-date${d.late ? " late" : ""}">${ic("calendar", "ico-sm")}${d.d}${d.late ? ", passed" : ""}</span>`}</div>
  ${d.reason ? `<span class="deal-company">${d.reason}</span>` : ""}
  <div class="deal-foot">${person(d.o, { muted: true })}</div>
</article>`;
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");

const column = (s) => {
  const ds = deals.filter((d) => d.s === s.name);
  const total = ds.reduce((n, d) => n + d.a, 0);
  const closed = s.cat !== "Open";
  return `
<section class="col${s.cat === "Won" ? " col-won col-closed" : s.cat === "Lost" ? " col-lost col-closed" : ""}" aria-label="${s.name}"${closed ? ` data-close="${s.cat.toLowerCase()}"` : ""}>
  <div class="col-head">
    <div class="col-title"><h2 class="col-name">${s.name}</h2><span class="col-prob">${closed ? "Last 30 days" : s.p + "%"}</span></div>
    <div class="col-total"><strong>${usd(total)}</strong><span>${ds.length} ${ds.length === 1 ? "deal" : "deals"}</span></div>
    <div class="col-meter" aria-hidden="true"><i style="width:${s.p}%"></i></div>
  </div>
  <div class="col-body">${ds.map(card).join("")}</div>
</section>`;
};

const openDeals = deals.filter((d) => !["Won", "Lost"].includes(d.s));
const openTotal = openDeals.reduce((n, d) => n + d.a, 0);
const weighted = openDeals.reduce((n, d) => n + d.a * stages.find((s) => s.name === d.s).p / 100, 0);

const listView = `
<div class="panel deal-list">
  <div class="table-wrap"><table class="table stackable">
    <thead><tr><th scope="col">Deal</th><th scope="col">Stage</th><th scope="col" class="num">Amount</th><th scope="col">Owner</th><th scope="col" aria-sort="ascending"><button class="sort" type="button">Expected close${ic("chevron-down", "ico-sm")}</button></th></tr></thead>
    <tbody>${openDeals.map((d) => `<tr><td><div class="cell-primary"><a href="deal-detail.html">${d.t}</a><span>${d.c}</span></div></td><td data-pin><span class="badge">${d.s}</span></td><td class="num m-a">${usd(d.a)}</td><td>${person(d.o)}</td><td class="nowrap tabular m-b${d.late ? " danger-text" : ""}"><span class="show-sm">Closes&nbsp;</span>${d.d}${d.late ? ", passed" : ""}</td></tr>`).join("")}</tbody>
  </table></div>
  <div class="table-foot"><span>13 open deals</span><span class="tabular">Total ${usd(openTotal)}</span></div>
</div>`;

const boardSkeleton = `<div class="board">${stages.map((s) => `<div class="col"><div class="col-head"><div class="col-title"><h2 class="col-name">${s.name}</h2></div><span class="skeleton" style="width:50%;height:1rem"></span></div><div class="col-body">${[1, 2].map(() => `<div class="deal-card"><span class="skeleton" style="width:80%"></span><span class="skeleton skeleton-sm" style="width:50%"></span><span class="skeleton" style="width:35%"></span></div>`).join("")}</div></div>`).join("")}</div>`;

const companyPicker = (id, val = "") => `<div class="input-icon">${ic("search")}<input class="input" id="${id}" role="combobox" aria-expanded="false" aria-autocomplete="list" placeholder="Search companies you can see"${val ? ` value="${val}"` : ""}></div>`;

export const newDealDialog = dialog({
  id: "dlg-new-deal", title: "New deal", size: "dialog-lg",
  body: `<p class="hint">Fields marked <span class="req" aria-hidden="true">*</span> are required.</p>
  ${field({ id: "nd-title", label: "Title", req: true, ph: "What is being sold, for example Pallet wrap contract", attrs: "maxlength=200" })}
  <div class="pair">${field({ id: "nd-amount", label: "Amount", req: true, control: money("nd-amount") })}${field({ id: "nd-close", label: "Expected close", type: "date" })}</div>
  <div class="pair">${field({ id: "nd-pipe", label: "Pipeline", req: true, control: select("nd-pipe", pipelines.map((p) => p.name), "New business") })}${field({ id: "nd-stage", label: "Stage", req: true, control: select("nd-stage", ["New, 10%", "Qualified, 25%", "Proposal, 50%", "Negotiation, 75%"], "New, 10%"), hint: "New deals start in an open stage." })}</div>
  ${field({ id: "nd-company", label: "Company", control: companyPicker("nd-company"), hint: "Only active companies you can see are listed." })}
  ${field({ id: "nd-owner", label: "Owner", control: select("nd-owner", ["Amara Okafor (you)", "Daniel Reyes", "Priya Nair", "Tomás Lindqvist", "Hana Kobayashi"], "Amara Okafor (you)") })}`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Creating…" data-toast="Deal created">Create deal</button>`,
});

const closeDialogs = `
${dialog({ id: "dlg-won", title: "Mark as won", desc: `<span id="close-deal-title">Cold-chain packaging pilot</span> moves to Won and an onboarding task is created for its owner.`,
  body: `${field({ id: "won-amt", label: "Closing amount", req: true, control: money("won-amt", "42,750.00"), hint: "Pre-filled with the deal amount. Change it if the final figure differs." })}`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Deal marked as won">Mark as won</button>` })}
${dialog({ id: "dlg-lost", title: "Mark as lost", desc: "Cold-chain packaging pilot moves to Lost. You can reopen it later.",
  body: `${field({ id: "lost-amt", label: "Closing amount", req: true, control: money("lost-amt", "42,750.00") })}
  <div class="field"><label class="label" for="lost-reason">Loss reason<span class="req" aria-hidden="true">*</span></label><textarea class="textarea" id="lost-reason" maxlength="500" required placeholder="Why the customer did not go ahead"></textarea><span class="counter tabular">0 / 500</span></div>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Deal marked as lost">Mark as lost</button>` })}
${dialog({ id: "dlg-reopen", title: "Reopen deal", desc: "Holiday gift boxes leaves Won and stops counting in won totals until it closes again.",
  body: `${field({ id: "ro-stage", label: "Move to stage", req: true, control: select("ro-stage", ["New, 10%", "Qualified, 25%", "Proposal, 50%", "Negotiation, 75%"], "Negotiation, 75%"), hint: "Only open stages of this pipeline are listed." })}`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Reopening…" data-toast="Deal reopened">Reopen deal</button>` })}`;

export const deals_ = appPage({
  title: "Deals", nav: "Deals", crumbs: [["Sales", "deals.html"], ["Deals"]],
  body: `
<div class="page-head">
  <div>
    <h1>Deals</h1>
    <div class="head-meta"><span class="tabular">${openDeals.length} open deals worth ${usd(openTotal)}</span><span class="tabular">Weighted forecast ${usd(weighted)}</span></div>
  </div>
  <div class="page-actions"><button class="btn btn-primary" type="button" data-open="dlg-new-deal">${ic("plus")}New deal</button></div>
</div>
<div class="toolbar toolbar-gap">
  <div class="ws-anchor"><button class="btn btn-secondary btn-sm" type="button" data-menu="pipe-menu" aria-haspopup="menu" aria-expanded="false">${ic("kanban")}New business${ic("chevron-down", "subtle")}</button>
    <div class="menu" id="pipe-menu" role="menu" hidden style="position:absolute;top:calc(100% + 4px);left:0;z-index:20">
      ${pipelines.map((p, i) => `<button class="menu-item" role="menuitemradio" aria-checked="${i === 0}" type="button">${i === 0 ? ic("check") : '<span class="ico"></span>'}${p.name}<span class="subtle tabular" style="margin-left:auto">${p.deals}</span></button>`).join("")}
      <div class="menu-sep"></div><a class="menu-item" role="menuitem" href="settings-pipelines.html">${ic("sliders")}Edit pipelines</a>
    </div></div>
  <button class="btn btn-secondary btn-sm" type="button">${ic("user")}Owner: anyone${ic("chevron-down", "subtle")}</button>
  <div class="input-icon">${ic("search")}<input class="input" placeholder="Search deals" aria-label="Search deals"></div>
  <span class="spacer"></span>
  <div class="segmented" data-target="deal-views" data-key="view"><button type="button" aria-pressed="true" data-value="board">${ic("kanban")}Board</button><button type="button" aria-pressed="false" data-value="list">${ic("list")}List</button></div>
</div>
${region({ label: "Deals",
  data: `<div id="deal-views" data-view="board"><div class="board-wrap"><div class="board">${stages.map(column).join("")}</div></div>${listView}</div>
  <p class="hint" style="margin-top:var(--s-3)">Drag a card to change its stage, or use its menu. Dropping on Won or Lost asks for the closing amount first.</p>`,
  loading: `<div class="board-wrap">${boardSkeleton}</div>`,
  empty: `<div class="panel">${emptyState({ icon: "kanban", title: "Create your pipeline", body: "A pipeline holds your deal stages. Start from the template (New, Qualified, Proposal, Negotiation, Won, Lost) and change anything you need. Managers and Reps see “No pipeline yet. Ask an Owner or Admin to set one up.”", action: `<a class="btn btn-primary btn-sm" href="settings-pipelines.html">${ic("plus")}Create pipeline</a>` })}</div>`,
  error: `<div class="panel">${errorState("Deals")}</div>` })}`,
  dialogs: newDealDialog + closeDialogs,
});

// ---------------- Deal detail ----------------
const timeline = `
<div class="timeline">
  <div class="tl-item"><span class="tl-icon">${ic("phone")}</span><div><div class="tl-head"><strong>Call</strong><span>Pricing follow-up with Kwame</span></div><div class="tl-meta">Tomás Lindqvist, 8 Dec 2026, 2:30 PM EST</div><p class="tl-desc">Kwame wants the pilot to start with two depots in Newark and Elizabeth before the March rollout. Asked for revised pallet pricing at 1,200 units a month and a sample of the insulated liner by Friday. He needs sign-off from Ines on the delivery windows before he can send it to legal.</p><button class="tl-more" type="button">Show more</button></div></div>
  <div class="tl-item"><span class="tl-icon">${ic("mail")}</span><div><div class="tl-head"><strong>Email</strong><span>Sent revised pilot pricing</span></div><div class="tl-meta">Tomás Lindqvist, 3 Dec 2026, 10:12 AM EST</div></div></div>
  <div class="tl-item"><span class="tl-icon">${ic("calendar")}</span><div><div class="tl-head"><strong>Meeting</strong><span>Site visit, Newark depot</span></div><div class="tl-meta">Priya Nair, 26 Nov 2026, 9:00 AM EST</div><p class="tl-desc">Walked the cold room with Ines Carvalho. Current boxes lose temperature after 18 hours; they need 36.</p></div></div>
  <div class="tl-item"><span class="tl-icon">${ic("note")}</span><div><div class="tl-head"><strong>Note</strong><span>Referred by Oro Bakery</span><span class="badge badge-outline">From lead</span></div><div class="tl-meta">Tomás Lindqvist, 4 Nov 2026, 4:45 PM EST</div></div></div>
</div>`;

export const composer = (target) => `
<form class="composer" onsubmit="event.preventDefault()">
  <div class="segmented" role="group" aria-label="Activity type"><button type="button" aria-pressed="false">${ic("phone")}Call</button><button type="button" aria-pressed="false">${ic("mail")}Email</button><button type="button" aria-pressed="false">${ic("calendar")}Meeting</button><button type="button" aria-pressed="true">${ic("note")}Note</button></div>
  <div class="composer-row">
    <div class="field"><label class="label sr-only" for="act-subj-${target}">Subject</label><input class="input" id="act-subj-${target}" placeholder="Subject, for example Called about delivery windows" maxlength="200"></div>
    <div class="field"><label class="label sr-only" for="act-when-${target}">When</label><input class="input tabular" id="act-when-${target}" type="datetime-local" value="2026-12-10T09:30" aria-describedby="act-tz-${target}"></div>
  </div>
  <div class="field"><label class="label sr-only" for="act-desc-${target}">Details</label><textarea class="textarea" id="act-desc-${target}" rows="2" maxlength="5000" placeholder="Details (optional)"></textarea></div>
  <div class="composer-foot"><span class="hint" id="act-tz-${target}">Times are in EST, the workspace time zone.</span><button class="btn btn-primary btn-sm" type="button" data-toast="Activity logged">Log activity</button></div>
</form>`;

export const taskPanel = (items) => `
<section class="panel">
  <div class="panel-head"><h2 class="panel-title">Tasks</h2><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-task">${ic("plus")}Add task</button></div>
  ${region({ label: "Tasks",
    data: `<div class="panel-body" style="padding-block:0">${items}</div>`,
    loading: skelList(3),
    empty: emptyState({ icon: "tasks", title: "No open tasks", body: "Add a task to remember the next step.", action: `<button class="btn btn-secondary btn-sm" type="button" data-open="dlg-task">${ic("plus")}Add task</button>` }),
    error: errorState("Tasks") })}
</section>`;

export const task = ({ title, due, overdue, priority, who, done, sys }) => `
<div class="task${done ? " done" : ""}" data-task><label class="check" style="margin-top:2px"><input type="checkbox"${done ? " checked" : ""} aria-label="${done ? "Reopen" : "Complete"}: ${title}"></label>
<div><div class="task-title">${title}</div><div class="task-meta">${overdue ? `<span class="badge badge-danger">${ic("clock")}Overdue</span>` : ""}<span class="tabular">${due}</span>${priority && priority !== "Normal" ? prio(priority) : ""}${sys ? "<span>Created by Folio</span>" : ""}</div></div>
${who ? av(who) : `<span class="subtle" style="font-size:var(--text-sm)">Unassigned</span>`}</div>`;

export const taskDialog = (target = "Cold-chain packaging pilot") => dialog({
  id: "dlg-task", title: "New task", desc: `On ${target}`,
  body: `${field({ id: "tk-title", label: "Title", req: true, ph: "For example Send the pilot contract", attrs: "maxlength=200" })}
  <div class="pair">${field({ id: "tk-due", label: "Due", req: true, type: "datetime-local", value: "2026-12-11T17:00", hint: "EST, the workspace time zone." })}
  ${field({ id: "tk-prio", label: "Priority", control: select("tk-prio", ["Low", "Normal", "High"], "Normal") })}</div>
  ${field({ id: "tk-who", label: "Assignee", req: true, control: select("tk-who", ["Tomás Lindqvist", "Priya Nair", "Amara Okafor (you)", "Daniel Reyes", "Hana Kobayashi"], "Tomás Lindqvist"), hint: "Only members allowed to work on this record are listed." })}
  <div class="field"><label class="label" for="tk-desc">Description</label><textarea class="textarea" id="tk-desc" rows="2" maxlength="5000"></textarea></div>
  <fieldset class="group"><legend>Reminders</legend><span class="hint hint-tight">Up to 5. Sent by email at these times (EST).</span>
    <div class="reminder-list">
      <div class="reminder"><input class="input tabular" type="datetime-local" value="2026-12-11T09:00" aria-label="Reminder 1"><button class="btn btn-ghost btn-icon" type="button" aria-label="Remove reminder 1">${ic("x")}</button></div>
      <button class="btn btn-ghost btn-sm" type="button" style="justify-self:start">${ic("plus")}Add reminder</button>
    </div></fieldset>`,
  foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Task added">Add task</button>`,
});

const history = `
<div class="table-wrap"><table class="table">
  <thead><tr><th scope="col">When</th><th scope="col">Change</th><th scope="col">By</th></tr></thead>
  <tbody>
    <tr><td class="nowrap tabular muted">7 Dec, 11:04 AM</td><td><span class="change">Amount <del class="subtle">$38,000</del> ${ic("chevron-right", "ico-sm subtle")} $42,750</span></td><td>${person("TL")}</td></tr>
    <tr><td class="nowrap tabular muted">27 Nov, 3:18 PM</td><td><span class="change">Stage Qualified ${ic("chevron-right", "ico-sm subtle")} Proposal, 50%</span></td><td>${person("TL")}</td></tr>
    <tr><td class="nowrap tabular muted">12 Nov, 9:41 AM</td><td><span class="change">Stage New ${ic("chevron-right", "ico-sm subtle")} Qualified, 25%</span></td><td>${person("TL")}</td></tr>
    <tr><td class="nowrap tabular muted">4 Nov, 4:45 PM</td><td><span class="change">Created in New, 10%, at $38,000 from lead Kwame Mensah</span></td><td>${person("TL")}</td></tr>
  </tbody></table></div>`;

export const dealDetail = appPage({
  title: "Cold-chain packaging pilot", nav: "Deals", wide: "page-work",
  crumbs: [["Deals", "deals.html"], ["New business", "deals.html"], ["Cold-chain packaging pilot"]],
  body: `
<div class="page-head" style="align-items:flex-start">
  <div>
    <div class="head-title"><h1 class="record-name">Cold-chain packaging pilot</h1><span class="badge">Open</span></div>
    <div class="head-meta"><span>${ic("building")}<a href="company-detail.html">Atlas Freight Partners</a></span><span>${person("TL")}</span><span>${ic("kanban")}New business</span></div>
  </div>
  <div class="page-actions">
    <button class="btn btn-secondary" type="button" data-open="dlg-edit-deal">${ic("pencil")}Edit</button>
    <div class="ws-anchor"><button class="btn btn-secondary btn-icon" type="button" aria-label="More actions" data-menu="deal-more" aria-haspopup="menu" aria-expanded="false">${ic("more")}</button>
      <div class="menu" id="deal-more" role="menu" hidden style="position:absolute;right:0;top:calc(100% + 4px);z-index:20">
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-assign">${ic("user-plus")}Reassign owner</button>
        <button class="menu-item" role="menuitem" type="button" data-open="dlg-archive">${ic("archive")}Archive deal</button>
      </div></div>
  </div>
</div>

<section class="panel" style="margin-bottom:var(--s-6)">
  <div class="panel-body">
    <div class="stage-track" role="group" aria-label="Stage">
      <button class="stage-step done" type="button" data-toast="Deal moved to New" data-undo><strong>New</strong><span>10%</span></button>
      <button class="stage-step done" type="button" data-toast="Deal moved to Qualified" data-undo><strong>Qualified</strong><span>25%</span></button>
      <button class="stage-step current" type="button" aria-current="step"><strong>Proposal</strong><span>50%, 13 days</span></button>
      <button class="stage-step" type="button" data-toast="Deal moved to Negotiation" data-undo><strong>Negotiation</strong><span>75%</span></button>
      <div class="stage-close"><button class="btn btn-secondary" type="button" data-open="dlg-lost">${ic("x-circle")}Mark as lost</button><button class="btn btn-primary" type="button" data-open="dlg-won">${ic("check-circle")}Mark as won</button></div>
    </div>
  </div>
  <dl class="deal-figures" style="margin:0">
    <div><dt>Amount</dt><dd>$42,750</dd></div>
    <div><dt>Weighted</dt><dd>$21,375</dd></div>
    <div><dt>Expected close</dt><dd class="danger-text">5 Dec 2026, passed</dd></div>
    <div><dt>Age</dt><dd>36 days</dd></div>
  </dl>
</section>

<div class="record">
  <div class="record-summary">
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Details</h2><button class="btn btn-ghost btn-sm" type="button" data-open="dlg-edit-deal">Edit</button></div>
      <div class="panel-body"><dl class="fields">
        <div><dt>Title</dt><dd>Cold-chain packaging pilot</dd></div>
        <div><dt>Pipeline</dt><dd>New business</dd></div>
        <div><dt>Stage</dt><dd>Proposal, 50%</dd></div>
        <div><dt>Amount</dt><dd class="tabular">$42,750.00 USD</dd></div>
        <div><dt>Expected close</dt><dd class="tabular">5 Dec 2026</dd></div>
        <div><dt>Owner</dt><dd>${person("TL")}</dd></div>
        <div><dt>Created</dt><dd class="tabular">4 Nov 2026, from lead <a href="lead-detail.html">Kwame Mensah</a></dd></div>
      </dl></div>
    </section>
  </div>

  <div class="record-main">
    <section class="panel">
      <div class="tabs" role="tablist" data-tabs style="padding:0 var(--s-4)">
        <button class="tab" role="tab" aria-selected="true" aria-controls="p-tl" id="t-tl" type="button">Timeline <span class="count">4</span></button>
        <button class="tab" role="tab" aria-selected="false" aria-controls="p-hist" id="t-hist" type="button" tabindex="-1">History <span class="count">4</span></button>
      </div>
      <div id="p-tl" role="tabpanel" aria-labelledby="t-tl">
        ${composer("deal")}
        ${region({ label: "Timeline", data: `<div class="panel-body">${timeline}</div>`, loading: skelList(4),
          empty: emptyState({ icon: "history", title: "No activity yet", body: "Log the first call or note." }), error: errorState("Timeline") })}
      </div>
      <div id="p-hist" role="tabpanel" aria-labelledby="t-hist" hidden>${history}</div>
    </section>
  </div>

  <div class="record-rail">
    ${taskPanel(task({ title: "Send cold-chain pilot contract", due: "9 Dec, 5:00 PM EST", overdue: true, priority: "High", who: "TL" }) + task({ title: "Ship insulated liner sample", due: "11 Dec, 12:00 PM EST", priority: "Normal", who: "PN" }) + task({ title: "Confirm pallet dimensions with the warehouse", due: "Completed 2 Dec", who: "PN", done: true }))}
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Contacts</h2><button class="btn btn-ghost btn-sm" type="button" data-toast="Contact picker opens here">${ic("plus")}Add</button></div>
      <div class="related">
        <div class="related-item">${av("KM", "avatar-md")}<div class="grow"><a class="link-quiet" href="contact-detail.html">Kwame Mensah</a><span>Decision maker</span></div><span class="badge badge-accent">Primary</span></div>
        <div class="related-item">${av("IC", "avatar-md")}<div class="grow"><a class="link-quiet" href="contact-detail.html">Ines Carvalho</a><span>Signs off delivery windows</span></div></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Company</h2></div>
      <div class="related"><div class="related-item"><span class="empty-mark" style="width:2rem;height:2rem">${ic("building")}</span><div class="grow"><a class="link-quiet" href="company-detail.html">Atlas Freight Partners</a><span>Logistics, 2 open deals</span></div></div></div>
    </section>
  </div>
</div>`,
  dialogs: closeDialogs + taskDialog() + assignDialog() + archiveDialog({ what: "deal", name: "Cold-chain packaging pilot", effect: "The deal leaves the board and stops counting in pipeline totals and reports. Its contacts, activities and tasks stay." }) + dialog({ id: "dlg-edit-deal", title: "Edit deal", size: "dialog-lg",
    body: `${field({ id: "ed-title", label: "Title", req: true, value: "Cold-chain packaging pilot" })}
    <div class="pair">${field({ id: "ed-amt", label: "Amount", req: true, control: money("ed-amt", "42,750.00") })}${field({ id: "ed-close", label: "Expected close", type: "date", value: "2026-12-05" })}</div>
    ${field({ id: "ed-co", label: "Company", control: companyPicker("ed-co", "Atlas Freight Partners") })}
    <div class="banner banner-info">${ic("info")}<div class="banner-body"><span class="muted">Owner changes go through Reassign owner, so they are recorded on their own.</span></div></div>`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Saving…" data-toast="Deal saved">Save changes</button>` }),
});
export const pages = { "deals.html": deals_, "deal-detail.html": dealDetail };
