// Placeholder screens so the sidebar can be judged inside a working application. Sample data only.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc } = FolioNav.dom;
  const icon = (n, c) => FolioNav.icons.icon(n, c);

  const PEOPLE = ["Priya Nair", "Tomás Lindqvist", "Hana Kobayashi", "Daniel Reyes"];
  const COMPANIES = ["Atlas Freight Partners", "Greenleaf Grocers", "Summit Ridge Brewing", "Bellwether Dental Group", "Pinecrest Florists", "Oro Bakery Co."];
  const CONTACTS = ["Kwame Mensah", "Ines Carvalho", "Owen Pritchard", "Ruth Abernathy", "Grace Whitfield", "Sofia Marchetti"];
  const STATUS = ["New", "Contacted", "Qualified", "New", "Contacted", "Qualified"];
  const BADGE = { New: "badge", Contacted: "badge badge-info", Qualified: "badge badge-accent" };

  const head = (title, sub, actions = "") => `<div class="page-head"><div><h1 tabindex="-1">${esc(title)}</h1><p>${esc(sub)}</p></div><div class="page-actions">${actions}</div></div>`;
  const demo = (label, message, primary = true) => `<button type="button" class="btn ${primary ? "btn-primary" : "btn-secondary"}" data-demo="${esc(message)}">${primary ? icon("plus") : ""}${esc(label)}</button>`;
  const panel = (title, body) => `<section class="panel"><div class="panel-head"><h2 class="panel-title">${esc(title)}</h2></div>${body}</section>`;
  const metrics = (list) => `<div class="panel metric-row">${list.map(([l, v, f]) => `<div class="metric"><span class="metric-label">${esc(l)}</span><span class="metric-value">${esc(v)}</span><span class="metric-foot">${esc(f)}</span></div>`).join("")}</div>`;
  const rows = (list) => `<ul class="rows">${list.map(([title, sub, end]) => `<li><span class="grow"><strong>${esc(title)}</strong><span>${esc(sub)}</span></span><span class="subtle">${esc(end)}</span></li>`).join("")}</ul>`;
  const bars = (list) => `<div class="panel-body bars">${list.map(([l, v, w]) => `<div class="bar"><span>${esc(l)}</span><span><i style="width:${w}%"></i></span><span>${esc(v)}</span></div>`).join("")}</div>`;

  const TASKS = [
    ["Send revised quote to Atlas Freight", "Due today, Priya Nair", "High"],
    ["Call Owen Pritchard about the tasting order", "Due tomorrow, Tomás Lindqvist", "Normal"],
    ["Confirm delivery window with Greenleaf Grocers", "Due 18 Dec, Hana Kobayashi", "Normal"],
  ];

  const KINDS = {
    dashboard: (n) => `${head(n.label, "Where the pipeline stands this month.", demo("New deal", "The new deal form would open here."))}
<div class="stack-4">${metrics([["Open deals", "13", "$369,750"], ["Weighted forecast", "$192,345", "by stage probability"], ["Won this month", "$41,200", "4 deals"], ["Overdue tasks", "2", "of 7 open"]])}
<div class="grid-2">${panel("Value by stage", bars([["New", "$29,450", 16], ["Qualified", "$38,500", 21], ["Proposal", "$186,300", 100], ["Negotiation", "$115,500", 62]]))}${panel("Next tasks", rows(TASKS.map(([a, b]) => [a, b, ""])))}</div></div>`,
    tasks: (n) => `${head(n.label, "Follow-ups assigned to you and your team.", demo("New task", "The new task form would open here."))}${panel("Open", rows(TASKS))}`,
    inbox: (n) => `${head(n.label, "Newest first.", demo("Mark all read", "Everything marked as read.", false))}${panel("Messages", rows(CONTACTS.slice(0, 5).map((c, i) => [c, `${["Re: delivery schedule", "Question about the invoice", "Can we move the call?", "Contract signed", "Sample request"][i]}, ${COMPANIES[i]}`, `${9 + i}:${i}5`])))}`,
    list: (n) => `${head(n.label, "Sample records for layout.", demo("Add", `A form to add to ${n.label} would open here.`))}
<section class="panel"><div class="table-wrap"><table class="table stackable"><thead><tr><th>Name</th><th>Company</th><th>Status</th><th>Owner</th></tr></thead><tbody>
${CONTACTS.map((c, i) => `<tr><td>${esc(c)}</td><td>${esc(COMPANIES[i])}</td><td data-pin><span class="${BADGE[STATUS[i]]}">${STATUS[i]}</span></td><td data-owner>${esc(PEOPLE[i % PEOPLE.length])}</td></tr>`).join("")}
</tbody></table></div></section>`,
    board: (n) => `${head(n.label, "13 open, $369,750 in total.", demo("New deal", "The new deal form would open here."))}
<div class="board">${[["New", "10%", [["Packaging reorder", "Pinecrest Florists", "$4,150"], ["Spring catalogue", "Oro Bakery Co.", "$9,800"]]], ["Qualified", "25%", [["Pallet wrap contract", "Atlas Freight Partners", "$15,900"]]], ["Proposal", "50%", [["Cold-chain packaging pilot", "Atlas Freight Partners", "$42,750"], ["Taproom fit-out", "Summit Ridge Brewing", "$28,400"]]], ["Negotiation", "75%", [["Annual supply agreement", "Greenleaf Grocers", "$96,000"]]]]
      .map(([stage, p, deals]) => `<section class="col"><div class="col-head"><div class="col-title"><h2>${stage}</h2><span class="col-prob">${p}</span></div></div><div class="col-body">${deals.map(([t, c, v]) => `<article class="deal-card"><span class="deal-title">${esc(t)}</span><span class="deal-company">${esc(c)}</span><span class="deal-amount">${v}</span></article>`).join("")}</div></section>`).join("")}</div>`,
    report: (n) => `${head(n.label, "Last 90 days.", demo("Export", "A CSV export would start here.", false))}${panel("By team member", bars(PEOPLE.map((p, i) => [p, `${[34, 27, 19, 12][i]}%`, [100, 79, 56, 35][i]])))}`,
    settings: (n, info) => `${head(n.label, `Applies to ${info.workspace.name}.`)}
<section class="panel panel-body stack-4"><div class="field"><label class="label" for="f-name">Workspace name</label><input class="input" id="f-name" value="${esc(info.workspace.name)}"></div><div><button type="button" class="btn btn-primary" data-demo="Saved.">Save changes</button></div></section>`,
    help: (n) => `${head(n.label, "Guides and ways to reach us.")}${panel("Start here", rows([["Keyboard shortcuts", "Ctrl K searches pages, [ collapses the sidebar, arrow keys move within it.", ""], ["Arrange your sidebar", "Right-click an item (touch and hold on a phone), or open Settings, then My preferences.", ""], ["Contact support", "Replies within one business day.", ""]]))}`,
  };
  const WIDTH = { settings: "page-form", help: "page-form" };

  function render(node, info) {
    const kind = KINDS[node.page] ? node.page : "list";
    return `<div class="page ${WIDTH[kind] || "page-work"}">${KINDS[kind](node, info)}</div>`;
  }

  /** The personal preferences screen: favorites order, hidden pages, density. */
  function preferences({ model, prefs }) {
    const favorites = model.favorites.length
      ? `<ul class="rows">${model.favorites.map((f, i) => `<li><span class="grow"><strong>${esc(f.label)}</strong></span>
<button type="button" class="sb-iconbtn" data-pref="fav-up" data-id="${esc(f.id)}" aria-label="Move ${esc(f.label)} up"${i === 0 ? " disabled" : ""}>${icon("arrow-up")}</button>
<button type="button" class="sb-iconbtn" data-pref="fav-down" data-id="${esc(f.id)}" aria-label="Move ${esc(f.label)} down"${i === model.favorites.length - 1 ? " disabled" : ""}>${icon("arrow-down")}</button>
<button type="button" class="btn btn-ghost btn-sm" data-pref="unpin" data-id="${esc(f.id)}">Unpin</button></li>`).join("")}</ul>`
      : `<p class="panel-body muted">No favorites yet. Right-click any page in the sidebar (on a phone, touch and hold it) and choose “Pin to favorites”.</p>`;
    // Only pages this person could otherwise see can be listed here: the model already excluded the rest.
    const hidden = [...model.excluded.values()].filter((x) => x.stage === "user");
    const hiddenList = hidden.length
      ? `<ul class="rows">${hidden.map(({ item }) => `<li><span class="grow"><strong>${esc(item.label)}</strong></span><button type="button" class="btn btn-secondary btn-sm" data-pref="show" data-id="${esc(item.id)}">Show</button></li>`).join("")}</ul>`
      : `<p class="panel-body muted">Nothing is hidden.</p>`;
    return `<div class="page page-form">${head("My preferences", "Only your sidebar changes. Teammates keep their own.", `<button type="button" class="btn btn-secondary" data-pref="reset">${icon("rotate-ccw")}Reset</button>`)}
<div class="stack-4">
${panel("Density", `<div class="panel-body"><div class="segmented" role="group" aria-label="Sidebar density">${["comfortable", "compact"].map((d) => `<button type="button" data-pref="density" data-id="${d}" aria-pressed="${prefs.density === d}">${d === "compact" ? "Compact" : "Comfortable"}</button>`).join("")}</div></div>`)}
${panel("Favorites", favorites)}
${panel("Hidden pages", hiddenList)}
</div></div>`;
  }

  function blocked(kind, label, info, detail = "") {
    const text = {
      denied: [`You cannot open ${label}`, `${detail} Ask a workspace owner if you need it. In the real product the server refuses this request too; hiding a link is never the protection.`],
      missing: ["This page does not exist", "The address may be old, or the page was removed."],
    }[kind];
    return `<div class="page"><div class="empty empty-centered"><span class="empty-mark">${icon(kind === "denied" ? "lock" : "compass", "ico-lg")}</span><h1 class="empty-title" tabindex="-1">${esc(text[0])}</h1><p>${esc(text[1])}</p>${info.landing ? `<a class="btn btn-secondary btn-sm" href="#${esc(info.landing)}">Go to a page you can open</a>` : ""}</div></div>`;
  }

  function loading() {
    return `<div class="page" aria-busy="true"><span class="sr-only" role="status">Loading page</span><div class="page-head"><div class="stack-xs" style="width:14rem"><span class="skeleton" style="height:1.25rem;width:60%"></span><span class="skeleton" style="width:90%"></span></div></div>
<section class="panel panel-body stack-4">${Array.from({ length: 6 }, (_, i) => `<span class="skeleton" style="width:${50 + ((i * 17) % 45)}%"></span>`).join("")}</section></div>`;
  }

  FolioNav.pages = { render, preferences, blocked, loading };
})(globalThis);
