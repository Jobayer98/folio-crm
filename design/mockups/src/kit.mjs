// Building blocks shared by every mockup page: icons, people, badges, region states, dialogs and the two shells.
import { members, workspace, otherWorkspaces, me } from "./data.mjs";

export const ic = (n, cls = "") => `<svg aria-hidden="true" class="ico ${cls}"><use href="#i-${n}"/></svg>`;
export const av = (code, size = "") => `<span class="avatar ${size}" aria-hidden="true">${code}</span>`;
export const person = (code, opts = {}) => {
  if (!code) return `<span class="person subtle">${unassignedMark()}Unassigned</span>`;
  const m = members[code];
  const extra = m.status === "Deactivated" ? ` <span class="badge badge-outline">Deactivated</span>` : "";
  return `<span class="person">${av(code, opts.size || "")}<span class="${opts.muted ? "subtle" : ""}">${m.name}</span>${extra}</span>`;
};
const unassignedMark = () => `<span class="avatar avatar-empty" aria-hidden="true">${ic("user", "ico-sm")}</span>`;

export const leadBadge = (s) => ({
  New: `<span class="badge">New</span>`,
  Contacted: `<span class="badge badge-info">Contacted</span>`,
  Qualified: `<span class="badge badge-accent">Qualified</span>`,
  Converted: `<span class="badge badge-success">${ic("check")}Converted</span>`,
  Disqualified: `<span class="badge badge-outline">${ic("x")}Disqualified</span>`,
}[s]);
export const roleBadge = (r) => r === "Owner" ? `<span class="badge badge-accent">Owner</span>` : `<span class="badge">${r}</span>`;
export const prio = (p) => p === "High" ? `<span class="badge badge-warning">${ic("flag")}High</span>` : `<span class="badge badge-outline">${p}</span>`;

export const fullName = (r) => [r.first, r.last].filter(Boolean).join(" ");

/** Wraps a region so the mockup's state bar can switch it between data, loading, empty and error. */
export const region = ({ data, loading, empty, error, label = "" }) => `
<div class="region" data-region${label ? ` aria-label="${label}"` : ""}>
  <div data-when="data">${data}</div>
  <div data-when="loading" aria-busy="true"><span class="sr-only" role="status">Loading ${label.toLowerCase()}</span>${loading}</div>
  <div data-when="empty">${empty}</div>
  <div data-when="error">${error}</div>
</div>`;

export const emptyState = ({ icon, title, body, action = "", centered = false }) => `
<div class="empty${centered ? " empty-centered" : ""}">
  <span class="empty-mark">${ic(icon, "ico-lg")}</span>
  <h2 class="empty-title">${title}</h2>
  <p>${body}</p>
  ${action}
</div>`;

export const errorState = (what, ref = "req_7f3a2c91") => `
<div class="empty">
  <span class="empty-mark empty-mark-danger">${ic("alert-circle", "ico-lg")}</span>
  <h2 class="empty-title">${what} could not be loaded</h2>
  <p>The server did not answer. Try again; if it keeps failing, give support the reference <span class="tabular">${ref}</span>.</p>
  <button class="btn btn-secondary btn-sm" type="button" data-toast="Retrying…">${ic("refresh")}Try again</button>
</div>`;

export const skelTable = (cols, rows = 6) => `
<table class="table"><thead><tr>${cols.map((c) => `<th>${c}</th>`).join("")}</tr></thead><tbody>
${Array.from({ length: rows }, (_, r) => `<tr>${cols.map((_, i) => `<td>${i === 0
    ? `<div class="stack-xs"><span class="skeleton" style="width:${60 + ((r * 13) % 30)}%"></span><span class="skeleton skeleton-sm" style="width:${35 + ((r * 7) % 20)}%"></span></div>`
    : `<span class="skeleton" style="width:${40 + ((r * 11 + i * 17) % 45)}%"></span>`}</td>`).join("")}</tr>`).join("")}
</tbody></table>`;

export const skelList = (rows = 4) => `<div class="stack" style="gap:var(--s-5);padding:var(--s-4)">${Array.from({ length: rows }, (_, r) =>
  `<div class="skel-row"><span class="skeleton skeleton-dot"></span><div class="stack-xs"><span class="skeleton" style="width:${55 + ((r * 9) % 30)}%"></span><span class="skeleton skeleton-sm" style="width:${30 + ((r * 7) % 20)}%"></span></div></div>`).join("")}</div>`;

export const dialog = ({ id, title, body, foot, size = "", desc = "" }) => `
<div class="dialog-scrim" id="${id}" hidden>
  <div class="dialog ${size}" role="dialog" aria-modal="true" aria-labelledby="${id}-t">
    <div class="dialog-head"><div><h2 id="${id}-t">${title}</h2>${desc ? `<p class="muted dialog-desc">${desc}</p>` : ""}</div><button class="btn btn-ghost btn-icon btn-sm" type="button" data-close aria-label="Close">${ic("x")}</button></div>
    <div class="dialog-body">${body}</div>
    <div class="dialog-foot">${foot}</div>
  </div>
</div>`;

export const field = ({ id, label, req = false, value = "", type = "text", hint = "", ph = "", attrs = "", control }) => `
<div class="field"><label class="label" for="${id}">${label}${req ? `<span class="req" aria-hidden="true">*</span>` : ""}</label>
${control || `<input class="input" id="${id}" type="${type}"${value ? ` value="${value}"` : ""}${ph ? ` placeholder="${ph}"` : ""}${req ? " required" : ""} ${attrs}>`}
${hint ? `<span class="hint">${hint}</span>` : ""}</div>`;

export const select = (id, opts, sel, attrs = "") => `<select class="select" id="${id}" ${attrs}>${opts.map((o) => `<option${o === sel ? " selected" : ""}>${o}</option>`).join("")}</select>`;
export const phone = (id, value = "", ph = "201 555 0100") => `<div class="input-group"><select class="select" aria-label="Phone country"><option selected>US +1</option><option>CA +1</option><option>GB +44</option><option>BD +880</option></select><input class="input tabular" id="${id}" inputmode="tel"${value ? ` value="${value}"` : ""} placeholder="${ph}"></div>`;
export const money = (id, value = "") => `<div class="input-group"><span class="affix">USD</span><input class="input tabular" id="${id}" inputmode="decimal"${value ? ` value="${value}"` : ""} placeholder="0.00"></div>`;
export const emailOrPhone = (p, email = "", ph = "") => `
<fieldset class="group">
  <legend>Email or phone<span class="req" aria-hidden="true">*</span></legend>
  <span class="hint hint-tight">Enter an email address, a phone number or both.</span>
  <div class="pair">
    ${field({ id: p + "-email", label: "Email", type: "email", value: email, ph: "name@company.com" })}
    <div class="field"><label class="label" for="${p}-phone">Phone</label>${phone(p + "-phone", ph)}</div>
  </div>
</fieldset>`;

const NAV = [
  ["Workspace", [["home", "Home", "home.html"], ["chart", "Dashboard", "dashboard.html"], ["tasks", "My tasks", "tasks.html", 7]]],
  ["Customers", [["inbox", "Leads", "leads.html"], ["users", "Contacts", "contacts.html"], ["building", "Companies", "companies.html"]]],
  ["Sales", [["kanban", "Deals", "deals.html"], ["history", "Reports", "reports.html"]]],
  ["Administration", [["sliders", "Settings", "settings-general.html"]]],
];

const head = (title, extraCss = "") => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Folio mockup</title>
<meta name="description" content="Folio CRM mockup: ${title}.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<link rel="stylesheet" href="assets/tokens.css">
<link rel="stylesheet" href="assets/folio.css">
<link rel="stylesheet" href="assets/pages.css">${extraCss}
</head>`;

const mockBar = (states) => `
<div class="mock-bar" role="group" aria-label="Mockup controls">
  <a class="mock-home" href="index.html">${ic("list")}All screens</a>
  ${states ? `<div class="segmented" data-statebar>${(Array.isArray(states) ? states : ["Data", "Loading", "Empty", "Error"]).map((s, i) => `<button type="button" aria-pressed="${i === 0}" data-state="${s.toLowerCase()}">${s}</button>`).join("")}</div>` : ""}
</div>`;

const globalDialogs = () => `
<div class="dialog-scrim dialog-top" id="dlg-search" hidden>
  <div class="dialog dialog-search" role="dialog" aria-modal="true" aria-label="Search">
    <div class="search-head">${ic("search", "ico-lg subtle")}<input class="search-input" value="atl" aria-label="Search leads, contacts, companies and deals" autocomplete="off"><span class="kbd">Esc</span></div>
    <div class="search-results" role="listbox">
      <div class="menu-label">Companies</div>
      <a class="search-item" role="option" aria-selected="true" href="company-detail.html">${ic("building")}<span><strong>Atl</strong>as Freight Partners<span class="subtle"> atlasfreight.com</span></span><span class="kbd">↵</span></a>
      <div class="menu-label">Contacts</div>
      <a class="search-item" role="option" href="contact-detail.html">${ic("user")}<span>Kwame Mensah<span class="subtle"> Head of Procurement, <strong>Atl</strong>as Freight Partners</span></span></a>
      <a class="search-item" role="option" href="contact-detail.html">${ic("user")}<span>Ines Carvalho<span class="subtle"> Operations Manager, <strong>Atl</strong>as Freight Partners</span></span></a>
      <div class="menu-label">Deals</div>
      <a class="search-item" role="option" href="deal-detail.html">${ic("kanban")}<span>Cold-chain packaging pilot<span class="subtle"> Proposal, $42,750</span></span></a>
      <a class="search-item" role="option" href="deal-detail.html">${ic("kanban")}<span>Pallet wrap contract<span class="subtle"> Qualified, $15,900</span></span></a>
      <div class="menu-label">Leads</div>
      <div class="search-none">No leads match “atl”.</div>
    </div>
    <div class="search-foot"><span><span class="kbd">↑</span><span class="kbd">↓</span> to move</span><span><span class="kbd">↵</span> to open</span><span>Only records you can see are listed.</span></div>
  </div>
</div>`;

/** Signed-in page: sidebar, header, page body, dialogs and the mockup bar. */
export const appPage = ({ title, nav, crumbs = [], body, dialogs = "", states = true, wide = "page-work", headerActions = "", navItems = NAV }) => `${head(title)}
<body data-state="data">
<!--icons:start--><!--icons:end-->
<div class="app" id="app">
  <aside class="sidebar" id="sidebar" aria-label="Main navigation">
    <div class="ws-anchor">
      <button class="ws-switch" type="button" data-menu="ws-menu" aria-haspopup="menu" aria-expanded="false">
        <span class="ws-mark" aria-hidden="true">${workspace.initials}</span>
        <span class="ws-name"><strong>${workspace.name}</strong><span>${members[me].role}</span></span>
        ${ic("chevrons-updown", "subtle ws-chev")}
      </button>
      <div class="menu menu-ws" id="ws-menu" role="menu" hidden>
        <div class="menu-label">Your workspaces</div>
        <button class="menu-item" role="menuitemradio" aria-checked="true" type="button"><span class="ws-mark ws-mark-sm">${workspace.initials}</span><span class="grow">${workspace.name}<span class="subtle menu-sub">Owner</span></span>${ic("check")}</button>
        ${otherWorkspaces.map((w) => `<a class="menu-item" role="menuitemradio" aria-checked="false" href="home.html"><span class="ws-mark ws-mark-sm ws-mark-alt">${w.initials}</span><span class="grow">${w.name}<span class="subtle menu-sub">${w.role}</span></span></a>`).join("")}
        <div class="menu-sep"></div>
        <a class="menu-item" role="menuitem" href="onboarding.html">${ic("plus")}Create workspace</a>
      </div>
    </div>
    <nav class="nav">
      ${navItems.map(([g, items]) => `<div class="nav-group"><span class="nav-heading">${g}</span>${items.map(([i, l, h, n]) =>
        `<a class="nav-item" href="${h}"${l === nav ? ' aria-current="page"' : ""} data-tip="${l}">${ic(i)}<span class="nav-label">${l}</span>${n ? `<span class="count">${n}</span>` : ""}</a>`).join("")}</div>`).join("")}
    </nav>
    <div class="sidebar-foot">
      <button class="user-btn" type="button" data-menu="user-menu" aria-haspopup="menu" aria-expanded="false">${av(me, "avatar-md")}<span class="ws-name"><strong>${members[me].name}</strong><span>${members[me].email}</span></span></button>
      <div class="menu menu-user" id="user-menu" role="menu" hidden>
        <a class="menu-item" role="menuitem" href="workspaces.html">${ic("building")}Switch workspace</a>
        <a class="menu-item" role="menuitem" href="sign-in.html">${ic("logout")}Sign out</a>
      </div>
      <button class="btn btn-ghost btn-icon btn-sm collapse-btn" type="button" data-collapse aria-label="Collapse sidebar">${ic("panel")}</button>
    </div>
  </aside>
  <div class="drawer-scrim" data-drawer-close></div>
  <div class="main" id="main">
    <header class="topbar">
      <button class="btn btn-ghost btn-icon btn-sm menu-toggle" type="button" data-drawer aria-label="Open navigation">${ic("list")}</button>
      <nav class="breadcrumb" aria-label="Breadcrumb">${crumbs.map((c, i) => i < crumbs.length - 1 ? `<a href="${c[1]}">${c[0]}</a>${ic("chevron-right")}` : `<span aria-current="page">${c[0] || c}</span>`).join("")}</nav>
      <span class="grow"></span>
      ${headerActions}
      <button class="global-search" type="button" data-open="dlg-search" aria-label="Search">${ic("search")}<span class="gs-text">Search leads, contacts, companies, deals</span><span class="kbd">/</span></button>
    </header>
    <main class="page ${wide}">
${body}
    </main>
  </div>
</div>
${dialogs}
${globalDialogs()}
<div class="toast-region" aria-live="polite" id="toasts"></div>
${mockBar(states)}
<script src="assets/app.js"></script>
</body>
</html>
`;

/** Signed-out page: form column and the product glimpse. */
export const authPage = ({ title, body, aside = true, dialogs = "", states = false, step = 0 }) => `${head(title)}
<body data-state="${Array.isArray(states) ? states[0].toLowerCase() : "data"}">
<!--icons:start--><!--icons:end-->
<div class="auth${aside ? "" : " auth-single"}">
  <main class="auth-main">
    <a class="auth-logo" href="welcome.html"><span class="ws-mark" aria-hidden="true">F</span>Folio</a>
    <div class="auth-form">
${step ? flowSteps(step) : ""}${body}
    </div>
    <p class="auth-trust">${ic("lock", "ico-sm")}Each workspace’s records stay separate and visible only to its members.</p>
  </main>
  ${aside ? authAside() : ""}
</div>
${dialogs}
<div class="toast-region" aria-live="polite" id="toasts"></div>
${mockBar(states)}
<script src="assets/app.js"></script>
</body>
</html>
`;

/** Account setup is a real sequence: account, then email, then workspace. */
const flowSteps = (step) => `<ol class="flow-steps" aria-label="Setup progress">${["Account", "Verify email", "Workspace"].map((t, i) => {
  const n = i + 1; const st = n < step ? "done" : n === step ? "current" : "todo";
  return `<li class="flow-step ${st}"${st === "current" ? ' aria-current="step"' : ""}><span class="flow-mark" aria-hidden="true">${st === "done" ? ic("check", "ico-sm") : n}</span>${t}${st === "done" ? '<span class="sr-only"> (done)</span>' : ""}</li>`;
}).join("")}</ol>`;

/* The brand panel shows the product itself: a capture of the sample workspace's deals board, set at its real size
   and cut by the panel's edges. Refresh assets/showcase-deals.png when the board changes. */
const authAside = () => `
<aside class="auth-aside">
  <div class="showcase-copy">
    <h2 class="showcase-title">Know where every deal stands</h2>
    <p class="showcase-lede">Every stage, its odds and its value, moving toward won. Shared with your whole team.</p>
    <ul class="showcase-points">
      <li>Stage probabilities and a weighted forecast</li>
      <li>Calls, emails, meetings and tasks on every record</li>
      <li>Four roles and a full audit log</li>
    </ul>
  </div>
  <figure class="showcase-shot">
    <img src="assets/showcase-deals.png" width="1100" height="788" alt="Folio’s deals board for Lantern Bay Supply: 13 open deals worth $369,750 and a weighted forecast of $192,345, across New (10%, 3 deals, $29,450), Qualified (25%, 2 deals, $38,500), Proposal (50%, 6 deals, $186,300) and Negotiation (75%, 2 deals, $115,500).">
  </figure>
</aside>`;

/** Plain page (index): no shell. */
export const plainPage = ({ title, body }) => `${head(title, `\n<meta name="claude:search" content="Clickable mockups of a complete CRM web app: sign-in, home, dashboard, reports, tasks, leads, contacts, companies, a deals pipeline board, record pages and settings, with their dialogs and loading, empty and error states. Cool gray, deep blue accent, IBM Plex Sans. A UI prototype or design spec.">`)}
<body>
<!--icons:start--><!--icons:end-->
${body}
<script src="assets/app.js"></script>
</body>
</html>
`;
