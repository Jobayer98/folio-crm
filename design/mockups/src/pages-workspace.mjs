// Workspace: home, dashboard, reports and My tasks.
import { deals, stages, usd } from "./data.mjs";
import { ic, av, person, prio, region, emptyState, errorState, skelTable, skelList, dialog, field, select, appPage } from "./kit.mjs";
import { taskDialog } from "./pages-sales.mjs";

const open = deals.filter((d) => !["Won", "Lost"].includes(d.s));
const byStage = stages.filter((s) => s.cat === "Open").map((s) => {
  const ds = open.filter((d) => d.s === s.name);
  return { ...s, n: ds.length, v: ds.reduce((a, d) => a + d.a, 0) };
});
const maxV = Math.max(...byStage.map((s) => s.v));

const filters = `
<div class="toolbar toolbar-gap">
  <button class="btn btn-secondary btn-sm" type="button">${ic("calendar")}This month, 1 to 31 Dec 2026${ic("chevron-down", "subtle")}</button>
  <button class="btn btn-secondary btn-sm" type="button">${ic("kanban")}New business${ic("chevron-down", "subtle")}</button>
  <button class="btn btn-secondary btn-sm" type="button">${ic("user")}Owner: everyone you can see${ic("chevron-down", "subtle")}</button>
  <span class="spacer"></span>
  <span class="list-count">Amounts in USD. Dates in EST.</span>
</div>`;

const metric = (label, value, foot, def, id) => `
<div class="metric"><span class="metric-label">${label}<button type="button" aria-label="How ${label.toLowerCase()} is calculated" aria-describedby="${id}" data-menu="${id}" aria-expanded="false">${ic("info", "ico-sm")}</button></span>
<span class="metric-value">${value}</span><span class="metric-foot">${foot}</span>
<div class="menu def-pop" id="${id}" role="tooltip" hidden>${def}</div></div>`;

const stageChart = (id) => `
<div class="chart-switch"><h2 class="panel-title">Open pipeline by stage</h2><div class="segmented" data-target="${id}" data-key="chart"><button type="button" aria-pressed="true" data-value="chart">Chart</button><button type="button" aria-pressed="false" data-value="table">Table</button></div></div>
<div id="${id}" data-chart="chart" style="margin-top:var(--s-4)">
  <div class="chart-graphic stack">
    <div class="bars" role="img" aria-label="Open pipeline value by stage: ${byStage.map((s) => `${s.name} ${usd(s.v)}`).join(", ")}">
      ${byStage.map((s) => `<div class="bar-row"><span class="lbl">${s.name} <span class="subtle tabular">${s.p}%</span></span><span class="bar"><i style="width:${Math.max(4, (s.v / maxV) * 100)}%"></i></span><span class="val">${usd(s.v)}<span class="val-sub">${s.n} ${s.n === 1 ? "deal" : "deals"}</span></span></div>`).join("")}
    </div>
    <div class="legend"><span><i></i>Open value, now</span></div>
  </div>
  <div class="chart-table table-wrap"><table class="table"><thead><tr><th scope="col">Stage</th><th scope="col" class="num">Probability</th><th scope="col" class="num">Deals</th><th scope="col" class="num">Value</th><th scope="col" class="num">Weighted</th></tr></thead>
  <tbody>${byStage.map((s) => `<tr><td>${s.name}</td><td class="num">${s.p}%</td><td class="num">${s.n}</td><td class="num">${usd(s.v)}</td><td class="num">${usd(s.v * s.p / 100)}</td></tr>`).join("")}</tbody></table></div>
</div>`;

// ---------------- Home ----------------
const home = appPage({ title: "Home", nav: "Home", crumbs: [["Home"]],
  body: `
<div class="page-head"><div><h1>Home</h1><p>Thursday, 10 December. What needs you today in Lantern Bay Supply.</p></div>
<div class="page-actions"><button class="btn btn-secondary" type="button" data-open="dlg-task">${ic("plus")}New task</button><a class="btn btn-primary" href="leads.html">${ic("plus")}New lead</a></div></div>
<div class="home-grid">
  <div class="stack" style="gap:var(--s-6)">
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Due today and overdue</h2><a class="btn btn-ghost btn-sm" href="tasks.html">All my tasks</a></div>
      ${region({ label: "Tasks", data: `<div>${[
        ["Call back Grace Whitfield about mailer sizes", "inbox", "Grace Whitfield", "9 Dec, 4:00 PM EST", true, "High"],
        ["Review Return-ready e-commerce boxes terms", "kanban", "Return-ready e-commerce boxes", "Today, 2:00 PM EST", false, "Normal"],
        ["Approve Q1 price list for Oro Bakery", "building", "Oro Bakery Co.", "Today, 5:00 PM EST", false, "Normal"],
      ].map(([t, i, target, due, od, p]) => `<div class="task-row" data-task><label class="check"><input type="checkbox" aria-label="Complete: ${t}"></label><div><div class="task-title">${t}</div><div class="task-meta"><span class="task-target">${ic(i, "ico-sm")}${target}</span></div></div><span class="task-meta hide-sm">${od ? `<span class="badge badge-danger">${ic("clock")}Overdue</span>` : ""}<span class="tabular">${due}</span></span>${p === "High" ? prio(p) : "<span></span>"}</div>`).join("")}</div>`,
        loading: skelList(3), empty: emptyState({ icon: "tasks", title: "Nothing due", body: "Nice. Tasks due today and overdue ones show here." }), error: errorState("Tasks") })}
    </section>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Deals closing in the next 30 days</h2><a class="btn btn-ghost btn-sm" href="deals.html">Open board</a></div>
      ${region({ label: "Deals", data: `<div class="table-wrap"><table class="table stackable"><thead><tr><th scope="col">Deal</th><th scope="col">Stage</th><th scope="col" class="num">Amount</th><th scope="col">Expected close</th></tr></thead><tbody>
        ${[["Cold-chain packaging pilot", "Atlas Freight Partners", "Proposal", 42750, "5 Dec, passed", true], ["Branded mailer program", "Bellwether Dental Group", "Proposal", 9600, "18 Dec"], ["Wholesale bread boxes, 2027", "Oro Bakery Co.", "Negotiation", 54000, "19 Dec"], ["Return-ready e-commerce boxes", "Redwood Outfitters", "Negotiation", 61500, "23 Dec"]]
          .map(([t, c, s, a, d, late]) => `<tr><td><div class="cell-primary"><a href="deal-detail.html">${t}</a><span>${c}</span></div></td><td data-pin><span class="badge">${s}</span></td><td class="num m-a">${usd(a)}</td><td class="nowrap tabular m-b${late ? " danger-text" : ""}"><span class="show-sm">Closes&nbsp;</span>${d}</td></tr>`).join("")}
      </tbody></table></div>`, loading: skelTable(["Deal", "Stage", "Amount", "Expected close"], 4),
        empty: emptyState({ icon: "kanban", title: "No deals closing soon", body: "Deals with an expected close date in the next 30 days show here." }), error: errorState("Deals") })}
    </section>
  </div>
  <div class="stack" style="gap:var(--s-6)">
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Getting started</h2><span class="list-count tabular">4 of 4 done</span></div>
      <div class="panel-body" style="padding-bottom:0"><div class="progress" aria-hidden="true"><i style="width:100%"></i></div></div>
      <ol class="steps">
        ${[["Create your workspace", "Lantern Bay Supply, USD, Eastern time."], ["Add your first contact", "214 contacts so far."], ["Set up your sales pipeline", "New business, 6 stages."], ["Invite your team", "5 members, 2 invitations pending."]]
          .map(([t, p], i) => `<li class="step done"><span class="step-mark" aria-hidden="true">${ic("check", "ico-sm")}</span><div><strong>${t}</strong><p>${p}</p></div><span class="sr-only">Completed</span></li>`).join("")}
      </ol>
      <div class="panel-body" style="border-top:1px solid var(--line)"><button class="btn btn-ghost btn-sm" type="button" data-toast="Getting started hidden">Hide this list</button></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2 class="panel-title">Pipeline now</h2><a class="btn btn-ghost btn-sm" href="dashboard.html">Dashboard</a></div>
      <dl class="deal-figures" style="margin:0;border-top:0"><div><dt>Open value</dt><dd>$369,750</dd></div><div><dt>Weighted</dt><dd>$192,345</dd></div></dl>
      <dl class="deal-figures" style="margin:0"><div><dt>Won in December</dt><dd>$32,400</dd></div><div><dt>Open deals</dt><dd>13</dd></div></dl>
    </section>
  </div>
</div>`,
  dialogs: taskDialog("a record you choose next") });

// ---------------- Dashboard ----------------
const dashboard = appPage({ title: "Dashboard", nav: "Dashboard", crumbs: [["Dashboard"]],
  body: `
<div class="page-head"><div><h1>Dashboard</h1><p>How the New business pipeline is doing in December.</p></div></div>
${filters}
${region({ label: "Dashboard",
  data: `
<div class="panel" style="margin-bottom:var(--s-4)"><div class="metric-row">
  ${metric("Open pipeline value", "$369,750", "13 open deals, now", "Sum of current open deal amounts. A snapshot of now, not filtered by close date.", "d1")}
  ${metric("Weighted forecast", "$192,345", "Open amount times stage probability", "Sum of each open deal’s amount times its stage’s probability today. A snapshot of now.", "d2")}
  ${metric("Won value", "$32,400", "2 deals closed in December", "Sum of closing amounts of deals currently won and closed in the period. Booked value, not cash collected.", "d3")}
  ${metric("Win rate", "50%", "2 won, 2 lost in December", "Won divided by won plus lost, for deals currently closed in the period. A reopened deal leaves both until it closes again.", "d4")}
</div></div>
<div class="panel" style="margin-bottom:var(--s-6)"><div class="metric-row">
  ${metric("Average deal size", "$16,200", "Won value divided by won deals", "Won value divided by the number of won deals in the period.", "d5")}
  ${metric("Sales cycle", "34 days", "From creation to win, on average", "Average time from a deal’s creation to its current win, for deals won in the period.", "d6")}
  ${metric("Lead conversion", "11%", "1 of 9 leads created in December", "Leads created in the period that have been converted by now, divided by leads created in the period.", "d7")}
  <div class="metric"><span class="metric-label">Reports</span><span class="metric-foot" style="color:var(--ink-2)">Stage duration and the funnel, with tables, are in Reports.</span><a class="btn btn-secondary btn-sm" href="reports.html" style="justify-self:start;margin-top:var(--s-2)">Open reports</a></div>
</div></div>
<div class="dash-grid">
  <section class="panel"><div class="panel-body">${stageChart("dash-chart")}</div></section>
  <section class="panel">
    <div class="panel-head"><h2 class="panel-title">Closed in December</h2></div>
    <div class="related">
      ${deals.filter((d) => ["Won", "Lost"].includes(d.s) && !d.d.includes("Nov")).map((d) => `<div class="related-item">${d.s === "Won" ? `<span class="badge badge-success">${ic("check-circle")}Won</span>` : `<span class="badge badge-danger">${ic("x-circle")}Lost</span>`}<div class="grow"><a class="link-quiet" href="deal-detail.html">${d.t}</a><span>${d.c}, ${d.d.replace(/^(Won|Lost) /, "")}${d.reason ? ". " + d.reason : ""}</span></div><span class="tabular">${usd(d.a)}</span></div>`).join("")}
    </div>
  </section>
</div>`,
  loading: `<div class="panel" style="margin-bottom:var(--s-4)"><div class="metric-row">${[1, 2, 3, 4].map(() => `<div class="metric"><span class="skeleton" style="width:50%"></span><span class="skeleton" style="width:70%;height:1.75rem"></span><span class="skeleton skeleton-sm" style="width:60%"></span></div>`).join("")}</div></div><div class="panel"><div class="panel-body stack">${[1, 2, 3, 4].map((i) => `<span class="skeleton" style="height:1.75rem;width:${30 + i * 15}%"></span>`).join("")}</div></div>`,
  empty: `<div class="panel">${emptyState({ icon: "chart", title: "No deals closed in this period", body: "Won value, win rate, average deal size and sales cycle need deals closed between 1 and 31 Dec. Open pipeline and the weighted forecast still show the pipeline as it is now. Where a figure divides by zero it shows a dash and says why.", action: `<button class="btn btn-secondary btn-sm" type="button">${ic("calendar")}Choose another period</button>` })}</div>`,
  error: `<div class="panel">${errorState("The dashboard")}</div>` })}`,
});

// ---------------- Reports ----------------
const durations = [["New", 6.2, 21], ["Qualified", 11.5, 17], ["Proposal", 14.8, 12], ["Negotiation", 9.1, 6]];
const maxD = 14.8;
const reports = appPage({ title: "Reports", nav: "Reports", crumbs: [["Sales", "deals.html"], ["Reports"]],
  body: `
<div class="page-head"><div><h1>Reports</h1><p>Where deals are now, and how long they stay in each stage.</p></div></div>
${filters}
<section class="panel">
  <div class="tabs" role="tablist" data-tabs style="padding:0 var(--s-4)">
    <button class="tab" role="tab" aria-selected="true" aria-controls="r-funnel" type="button">Funnel</button>
    <button class="tab" role="tab" aria-selected="false" aria-controls="r-dur" type="button" tabindex="-1">Stage duration</button>
  </div>
  ${region({ label: "Report",
    data: `<div id="r-funnel" role="tabpanel" class="panel-body stack" style="gap:var(--s-6)">
      <p class="muted" style="max-width:45rem">Open deals in each stage of New business right now, by count and value. Closed deals are not part of the funnel.</p>
      ${stageChart("rep-chart")}
    </div>
    <div id="r-dur" role="tabpanel" class="panel-body stack" style="gap:var(--s-6)" hidden>
      <p class="muted" style="max-width:45rem">Average days a deal spent in each stage, for deals you can see. Each visit to a stage counts on its own; a visit still in progress ends now.</p>
      <div class="bars" role="img" aria-label="Average days in stage: ${durations.map((d) => `${d[0]} ${d[1]} days`).join(", ")}">
        ${durations.map(([s, d, v]) => `<div class="bar-row"><span class="lbl">${s}</span><span class="bar soft"><i style="width:${(d / maxD) * 100}%">${v} visits</i></span><span class="val">${d} days</span></div>`).join("")}
      </div>
      <div class="table-wrap"><table class="table"><thead><tr><th scope="col">Stage</th><th scope="col" class="num">Average days</th><th scope="col" class="num">Visits</th><th scope="col" class="num">Still in stage</th></tr></thead>
      <tbody>${durations.map(([s, d, v], i) => `<tr><td>${s}</td><td class="num">${d}</td><td class="num">${v}</td><td class="num">${[3, 2, 6, 2][i]}</td></tr>`).join("")}</tbody></table></div>
    </div>`,
    loading: `<div class="panel-body stack">${[1, 2, 3, 4].map((i) => `<span class="skeleton" style="height:1.75rem;width:${25 + i * 17}%"></span>`).join("")}</div>`,
    empty: emptyState({ icon: "chart", title: "No open deals in this pipeline", body: "The funnel counts open deals. Add a deal or choose another pipeline." }),
    error: errorState("The report") })}
</section>`,
});

// ---------------- My tasks ----------------
const myTasks = [
  ["Overdue", [["Call back Grace Whitfield about mailer sizes", "inbox", "Grace Whitfield", "9 Dec, 4:00 PM EST", "High", true]]],
  ["Today", [["Review Return-ready e-commerce boxes terms", "kanban", "Return-ready e-commerce boxes", "2:00 PM EST", "Normal"], ["Approve Q1 price list for Oro Bakery", "building", "Oro Bakery Co.", "5:00 PM EST", "Normal"]]],
  ["Upcoming", [["Prepare renewal pack for Atlas Freight", "building", "Atlas Freight Partners", "Mon 14 Dec, 10:00 AM EST", "Low"], ["Check onboarding for Dental kit packaging", "kanban", "Dental kit packaging", "Tue 15 Dec, 9:00 AM EST", "Normal"], ["Lunch with Sofia Marchetti", "user", "Sofia Marchetti", "Thu 17 Dec, 12:30 PM EST", "Normal"], ["Year-end review of Wholesale bread boxes", "kanban", "Wholesale bread boxes, 2027", "Mon 21 Dec, 11:00 AM EST", "High"]]],
];
const taskRow = ([t, i, target, due, p, od], sel) => `<div class="task-row" data-task${sel ? ' aria-selected="true"' : ""}><label class="check"><input type="checkbox" aria-label="Complete: ${t}"></label><div><div class="task-title">${t}</div><div class="task-meta">${od ? `<span class="badge badge-danger show-sm">Overdue</span>` : ""}<span class="tabular show-sm">${due}</span><a class="task-target link-quiet" href="${i === "kanban" ? "deal-detail.html" : i === "building" ? "company-detail.html" : i === "inbox" ? "lead-detail.html" : "contact-detail.html"}">${ic(i, "ico-sm")}${target}</a></div></div><span class="task-meta hide-sm">${od ? `<span class="badge badge-danger">${ic("clock")}Overdue</span>` : ""}<span class="tabular nowrap">${due}</span></span><span class="row" style="gap:var(--s-2)">${p !== "Normal" ? prio(p) : ""}<button class="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Cancel task: ${t}" data-toast="Task cancelled" data-undo>${ic("x")}</button></span></div>`;

const tasksPage = appPage({ title: "My tasks", nav: "My tasks", crumbs: [["My tasks"]],
  body: `
<div class="page-head"><div><h1>My tasks</h1><p>7 open tasks assigned to you. Times in EST.</p></div>
<div class="page-actions"><button class="btn btn-primary" type="button" data-open="dlg-task">${ic("plus")}New task</button></div></div>
<div class="toolbar toolbar-gap">
  <div class="tabs" role="tablist" data-tabs style="border:0;gap:var(--s-5)">
    <button class="tab" role="tab" aria-selected="true" aria-controls="tk-mine" type="button">Mine <span class="count">7</span></button>
    <button class="tab" role="tab" aria-selected="false" aria-controls="tk-un" type="button" tabindex="-1">Unassigned <span class="count">2</span></button>
  </div>
  <span class="spacer"></span>
  <button class="chip" aria-pressed="true" type="button">Any priority</button><button class="chip" aria-pressed="false" type="button">High</button>
  <label class="check" style="font-size:var(--text-sm)"><input type="checkbox">Show completed</label>
</div>
<div class="tasks-layout">
  <div>
    <div id="tk-mine" role="tabpanel">${region({ label: "Tasks",
      data: myTasks.map(([g, items], gi) => `<section class="task-group"><div class="task-group-head"><h2${g === "Overdue" ? ' class="danger-text"' : ""}>${g}</h2><span class="list-count tabular">${items.length}</span></div><div class="panel">${items.map((t, i) => taskRow(t, gi === 0 && i === 0)).join("")}</div></section>`).join(""),
      loading: `<div class="panel">${skelList(6)}</div>`,
      empty: `<div class="panel">${emptyState({ icon: "check-circle", title: "Nothing due. Nice.", body: "Tasks assigned to you show here, grouped into overdue, today and upcoming." })}</div>`,
      error: `<div class="panel">${errorState("Tasks")}</div>` })}</div>
    <div id="tk-un" role="tabpanel" hidden>
      <div class="banner banner-info" style="margin-bottom:var(--s-4)">${ic("info")}<div class="banner-body"><span class="muted">Folio creates an onboarding task when a deal is won. If the deal’s owner is no longer active, the task waits here for an Owner or Admin to assign it.</span></div></div>
      <div class="panel">
        ${[["Onboard: Tote bag reorder", "Tote bag reorder", "Won 1 Dec by Marcus Bell (deactivated)", "Tue 8 Dec", true], ["Onboard: Warehouse signage kit", "Warehouse signage kit", "Won 27 Nov by Marcus Bell (deactivated)", "Fri 4 Dec", true]]
          .map(([t, d, why, due]) => `<div class="task-row task-row-un"><div><div class="task-title">${t}</div><div class="task-meta"><span class="task-target">${ic("kanban", "ico-sm")}${d}</span><span>${why}</span></div></div><span class="task-meta"><span class="badge badge-danger">${ic("clock")}Overdue</span><span class="tabular">${due}</span></span><button class="btn btn-secondary btn-sm" type="button" data-open="dlg-assign-task">Assign</button></div>`).join("")}
      </div>
    </div>
  </div>
  <aside class="panel task-detail" aria-label="Selected task">
    <div class="panel-head"><h2 class="panel-title" id="task-detail-title">Call back Grace Whitfield about mailer sizes</h2></div>
    <div class="panel-body stack">
      <dl class="fields">
        <div><dt>On</dt><dd><a href="lead-detail.html">Grace Whitfield</a>, lead at Bellwether Dental Group</dd></div>
        <div><dt>Due</dt><dd class="danger-text tabular">Wed 9 Dec 2026, 4:00 PM EST, overdue</dd></div>
        <div><dt>Priority</dt><dd>${prio("High")}</dd></div>
        <div><dt>Assignee</dt><dd>${person("AO")}</dd></div>
        <div><dt>Description</dt><dd>She wants to compare the 9 × 12 and 10 × 13 mailers before choosing. Have both samples ready.</dd></div>
        <div><dt>Reminders</dt><dd class="stack-xs"><span class="row" style="gap:var(--s-2)"><span class="badge badge-success">Sent</span><span class="tabular">9 Dec, 3:30 PM EST</span></span><span class="row" style="gap:var(--s-2)"><span class="badge badge-info">Scheduled</span><span class="tabular">10 Dec, 10:00 AM EST</span></span></dd></div>
        <div><dt>Created</dt><dd class="tabular">4 Dec 2026 by Priya Nair</dd></div>
      </dl>
      <div class="row"><button class="btn btn-primary btn-sm" type="button" data-toast="Task completed" data-undo>${ic("check")}Complete</button><button class="btn btn-secondary btn-sm" type="button" data-open="dlg-task">Edit</button><button class="btn btn-ghost btn-sm" type="button" data-toast="Task cancelled" data-undo>Cancel task</button></div>
    </div>
  </aside>
</div>`,
  dialogs: taskDialog("a record you choose") + dialog({ id: "dlg-assign-task", title: "Assign Onboard: Tote bag reorder",
    body: `${field({ id: "at-who", label: "Assignee", req: true, control: select("at-who", ["Tomás Lindqvist", "Hana Kobayashi", "Priya Nair", "Daniel Reyes", "Amara Okafor (you)"], "Hana Kobayashi"), hint: "Only active members are listed." })}`,
    foot: `<button class="btn btn-ghost" type="button" data-close>Cancel</button><button class="btn btn-primary" type="button" data-close data-pending="Assigning…" data-toast="Task assigned to Hana Kobayashi">Assign task</button>` }) });

export const pages = { "home.html": home, "dashboard.html": dashboard, "reports.html": reports, "tasks.html": tasksPage };
