/** Global search: pages and records, opened with Ctrl/Cmd+K. */
import { business, user } from "../selectors.js";
import { store } from "../store.js";
import { $, $$ } from "../utils/dom.js";
import { html, setHtml } from "../utils/html.js";
import { NAV_ITEMS } from "./navigation.js";
import { closeTop, openOverlay } from "./overlays.js";
import { icon } from "./ui.js";

function index() {
  const s = store.state;
  const entry = (type, iconName, title, sub, href, permission, extra = "") => ({ type, icon: iconName, title, sub, href, permission, haystack: `${title} ${sub} ${extra}`.toLowerCase() });
  return [
    ...NAV_ITEMS.map((i) => entry("Pages", i.icon, i.label, i.group, `#/${i.id}`, i.permission)),
    entry("Pages", "circle-user", "My profile", "Account", "#/account"),
    ...s.businesses.map((b) => entry("Businesses", "building-2", b.name, b.industry, `#/businesses/${b.id}`, "businesses.view", `${b.domain} ${b.id}`)),
    ...s.users.map((u) => entry("Users", "user", u.name, u.email, `#/users/${u.id}`, "users.view", u.id)),
    ...s.subscriptions.map((sub) => entry("Subscriptions", "repeat", `${business(sub.businessId).name} subscription`, sub.id, `#/subscriptions/${sub.id}`, "subscriptions.view")),
    ...s.invoices.map((inv) => entry("Invoices", "receipt", inv.number, business(inv.businessId).name, `#/billing/invoices/${inv.id}`, "billing.view", inv.id)),
    ...s.tickets.map((t) => entry("Tickets", "life-buoy", `${t.id} ${t.subject}`, business(t.businessId).name, `#/support/${t.id}`, "support.view", user(t.requesterUserId).name)),
    ...s.jobs.map((j) => entry("Jobs", "cpu", j.id, j.type, `#/jobs/${j.id}`, "operations.view")),
  ];
}

export function openPalette() {
  if ($(".palette")) return;
  const entries = index().filter((e) => store.can(e.permission));
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  setHtml(overlay, html`<div class="palette" role="dialog" aria-modal="true" aria-label="Search the platform">
    <div class="palette-input">${icon("search")}<input type="text" role="combobox" aria-expanded="true" aria-controls="palette-results" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Search businesses, users, invoices, tickets…" autofocus aria-label="Search the platform"><kbd class="kbd">Esc</kbd></div>
    <div class="palette-results" id="palette-results" role="listbox" aria-label="Results"></div>
    <div class="palette-foot" aria-hidden="true"><span>↑ ↓ to move</span><span>Enter to open</span></div></div>`);
  openOverlay(overlay);

  const input = $("input", overlay);
  const results = $("#palette-results", overlay);
  let selected = 0;

  const highlight = () => {
    const options = $$('[role="option"]', results);
    options.forEach((o, i) => o.setAttribute("aria-selected", String(i === selected)));
    const current = options[selected];
    input.setAttribute("aria-activedescendant", current?.id ?? "");
    current?.scrollIntoView({ block: "nearest" });
  };

  const draw = () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = words.length ? entries.filter((e) => words.every((w) => e.haystack.includes(w))) : entries.filter((e) => e.type === "Pages").slice(0, 8);
    const groups = new Map();
    for (const match of matches) {
      const list = groups.get(match.type) ?? [];
      if (list.length < (words.length ? 5 : 8)) list.push(match);
      groups.set(match.type, list);
    }
    let n = 0;
    selected = 0;
    setHtml(results, matches.length
      ? [...groups].map(([type, list]) => html`<div class="menu-label" role="presentation">${type}</div>${list.map((e) => html`<a class="palette-item" role="option" id="opt-${n++}" href="${e.href}" tabindex="-1">${icon(e.icon)}<span class="truncate">${e.title}</span><span class="sub">${e.sub}</span></a>`)}`)
      : html`<div class="state"><p>No results for “${input.value}”.</p></div>`);
    highlight();
  };

  const open = (option) => {
    const href = option.getAttribute("href");
    closeTop();
    location.hash = href.slice(1);
    $("#page").focus();
  };

  input.addEventListener("input", draw);
  input.addEventListener("keydown", (event) => {
    const options = $$('[role="option"]', results);
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!options.length) return;
      selected = (selected + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      highlight();
    } else if (event.key === "Enter" && options[selected]) {
      event.preventDefault();
      open(options[selected]);
    }
  });
  results.addEventListener("click", (event) => {
    const option = event.target.closest('[role="option"]');
    if (!option) return;
    event.preventDefault();
    open(option);
  });
  overlay.addEventListener("mousedown", (event) => {
    if (event.target === overlay) closeTop();
  });
  draw();
}
