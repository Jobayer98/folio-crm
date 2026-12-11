// Interactions for the Folio mockups: dialogs, menus, tabs, filters, board drag and drop, sidebar and state preview.
// Mockup only: nothing is sent anywhere; toasts stand in for the server's confirmation.
{
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } } };

  // Toasts
  const toast = (text, undo) => {
    const region = $("#toasts"); if (!region) return;
    const t = document.createElement("div");
    t.className = "toast toast-in";
    t.innerHTML = '<svg aria-hidden="true" class="ico"><use href="#i-check-circle"/></svg><span class="toast-body"></span>' + (undo ? '<button class="btn btn-ghost btn-sm" type="button">Undo</button>' : "");
    $(".toast-body", t).textContent = text;
    region.append(t);
    const btn = $("button", t); if (btn) btn.addEventListener("click", () => t.remove());
    setTimeout(() => t.remove(), 4500);
  };
  window.folioToast = toast;

  // Dialogs
  let opener = null;
  const openDialog = (id, from) => {
    const d = document.getElementById(id); if (!d) return;
    closeMenus(); opener = from || document.activeElement; d.hidden = false;
    const f = $("[autofocus], input:not([type=hidden]):not([disabled]), textarea, select, .dialog-foot .btn-primary, .dialog-foot .btn-danger", d);
    if (f) f.focus();
  };
  const closeDialog = (d) => { d.hidden = true; if (opener && opener.focus) opener.focus(); };
  document.addEventListener("click", (e) => {
    const o = e.target.closest("[data-open]");
    if (o) { e.preventDefault(); openDialog(o.dataset.open, o); return; }
    const c = e.target.closest("[data-close]");
    if (c) {
      const d = c.closest(".dialog-scrim");
      if (c.dataset.pending !== undefined) {
        // Never optimistic: the button shows its pending state until the "server" answers.
        if (c.getAttribute("aria-busy") === "true") return;
        const html = c.innerHTML; c.style.width = c.offsetWidth + "px"; c.setAttribute("aria-busy", "true");
        c.innerHTML = '<span class="spinner" aria-hidden="true"></span>' + (c.dataset.pending || "Saving…");
        setTimeout(() => { c.removeAttribute("aria-busy"); c.innerHTML = html; c.style.width = ""; closeDialog(d); if (c.dataset.toast) toast(c.dataset.toast); }, 1100);
        return;
      }
      closeDialog(d); if (c.dataset.toast) toast(c.dataset.toast, c.dataset.undo !== undefined);
      return;
    }
    if (e.target.classList.contains("dialog-scrim")) closeDialog(e.target);
    const t = e.target.closest("[data-toast]:not([data-close])");
    if (t) toast(t.dataset.toast, t.dataset.undo !== undefined);
  });
  // Trap Tab inside an open dialog.
  document.addEventListener("keydown", (e) => {
    const open = $$(".dialog-scrim").find((d) => !d.hidden);
    if (e.key === "Escape") { if (open) closeDialog(open); closeMenus(); closeDrawer(); return; }
    if (e.key === "Tab" && open) {
      const f = $$("a[href], button:not([disabled]), input:not([disabled]), select, textarea", open).filter((x) => x.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
    if (e.key === "/" && !open && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); openDialog("dlg-search"); }
  });

  // Menus
  const closeMenus = (except) => $$("[data-menu]").forEach((b) => { const m = document.getElementById(b.dataset.menu); if (m && m !== except) { m.hidden = true; b.setAttribute("aria-expanded", "false"); } });
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-menu]");
    if (b) { const m = document.getElementById(b.dataset.menu); const willOpen = m.hidden; closeMenus(m); m.hidden = !willOpen; b.setAttribute("aria-expanded", String(willOpen)); if (willOpen) { const f = $(".menu-item", m); if (f) f.focus(); } return; }
    if (!e.target.closest(".menu")) closeMenus();
  });
  document.addEventListener("keydown", (e) => {
    const m = document.activeElement.closest && document.activeElement.closest(".menu");
    if (!m || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const items = $$(".menu-item", m); const i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
  });

  // Tabs with panels
  $$("[data-tabs]").forEach((list) => {
    const tabs = $$('[role="tab"]', list);
    const show = (t) => tabs.forEach((x) => { const on = x === t; x.setAttribute("aria-selected", String(on)); x.tabIndex = on ? 0 : -1; const p = x.getAttribute("aria-controls"); if (p) document.getElementById(p).hidden = !on; });
    tabs.forEach((t, i) => {
      t.addEventListener("click", () => show(t));
      t.addEventListener("keydown", (e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length]; n.focus(); show(n); } });
    });
  });

  // Chips and segmented controls
  document.addEventListener("click", (e) => {
    const c = e.target.closest(".chip[aria-pressed]");
    if (c) $$(".chip[aria-pressed]", c.parentElement).forEach((g) => g.setAttribute("aria-pressed", String(g === c)));
    const s = e.target.closest(".segmented button");
    if (s) {
      const seg = s.parentElement;
      $$("button", seg).forEach((x) => x.setAttribute("aria-pressed", String(x === s)));
      if (seg.dataset.target) document.getElementById(seg.dataset.target).dataset[seg.dataset.key] = s.dataset.value;
    }
    const sw = e.target.closest('.switch button[role="switch"]');
    if (sw) sw.setAttribute("aria-checked", String(sw.getAttribute("aria-checked") !== "true"));
    const ex = e.target.closest(".expand-btn");
    if (ex) { const open = ex.getAttribute("aria-expanded") !== "true"; ex.setAttribute("aria-expanded", String(open)); document.getElementById(ex.getAttribute("aria-controls")).hidden = !open; }
    const more = e.target.closest(".tl-more");
    if (more) { const p = more.previousElementSibling; const open = p.style.webkitLineClamp === "unset"; p.style.webkitLineClamp = open ? "" : "unset"; more.textContent = open ? "Show more" : "Show less"; }
  });

  // Mockup state preview
  $$("[data-statebar] button").forEach((b) => b.addEventListener("click", () => { document.body.dataset.state = b.dataset.state; }));

  // Sidebar collapse and mobile drawer
  const app = $("#app");
  const closeDrawer = () => app && app.classList.remove("drawer-open");
  if (app) {
    if (store.get("folio.sidebar") === "collapsed") app.classList.add("collapsed");
    $$("[data-collapse]").forEach((b) => b.addEventListener("click", () => { const c = app.classList.toggle("collapsed"); store.set("folio.sidebar", c ? "collapsed" : "open"); b.setAttribute("aria-label", c ? "Expand sidebar" : "Collapse sidebar"); }));
    $$("[data-drawer]").forEach((b) => b.addEventListener("click", () => app.classList.add("drawer-open")));
    $$("[data-drawer-close]").forEach((b) => b.addEventListener("click", closeDrawer));
  }

  // Task checkboxes
  document.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-task] input[type=checkbox]");
    if (!cb) return;
    const row = cb.closest("[data-task]"); row.classList.toggle("done", cb.checked);
    toast(cb.checked ? "Task completed" : "Task reopened", cb.checked);
  });

  // Task list selection drives the detail panel
  $$(".task-row").forEach((r) => r.addEventListener("click", (e) => {
    if (e.target.closest("input, button, a")) return;
    $$(".task-row").forEach((x) => x.setAttribute("aria-selected", String(x === r)));
    const d = $("#task-detail-title"); if (d) d.textContent = $(".task-title", r).textContent;
  }));

  // Board drag and drop. Drops into Won or Lost open the close dialog first; nothing moves until it is confirmed.
  const fmt = (n) => "$" + Math.round(n).toLocaleString("en-US");
  const recount = () => $$(".board .col").forEach((col) => {
    const cards = $$(".deal-card", col);
    const total = cards.reduce((s, c) => s + Number(c.dataset.amount || 0), 0);
    const t = $(".col-total strong", col), n = $(".col-total span", col);
    if (t) t.textContent = fmt(total);
    if (n) n.textContent = cards.length + (cards.length === 1 ? " deal" : " deals");
  });
  let dragged = null;
  $$(".board .deal-card[draggable]").forEach((c) => {
    c.addEventListener("dragstart", (e) => { dragged = c; c.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; });
    c.addEventListener("dragend", () => { c.classList.remove("dragging"); $$(".col-body").forEach((b) => b.classList.remove("drop-target")); });
  });
  $$(".board .col-body").forEach((body) => {
    body.addEventListener("dragover", (e) => { e.preventDefault(); body.classList.add("drop-target"); });
    body.addEventListener("dragleave", () => body.classList.remove("drop-target"));
    body.addEventListener("drop", (e) => {
      e.preventDefault(); body.classList.remove("drop-target");
      if (!dragged) return;
      const col = body.closest(".col");
      if (col.dataset.close) { const tl = $("#close-deal-title"); if (tl) tl.textContent = $(".deal-title", dragged).textContent; openDialog(col.dataset.close === "won" ? "dlg-won" : "dlg-lost"); dragged = null; return; }
      body.prepend(dragged); recount(); toast("Deal moved to " + $(".col-title h3", col).textContent, true); dragged = null;
    });
  });

  // Open a dialog named in the hash, so the index can link straight to it.
  const h = location.hash.slice(1);
  if (h && document.getElementById(h) && document.getElementById(h).classList.contains("dialog-scrim")) openDialog(h);
}

// On narrow screens the settings tabs scroll sideways: bring the current one into view.
{
  const cur = document.querySelector('.settings-tabs [aria-current="page"]');
  if (cur) cur.parentElement.scrollLeft = cur.offsetLeft - cur.parentElement.offsetLeft - 16;
}
