// Command palette (Ctrl/Cmd + K). It is handed entries built from the resolved model, never the registry.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc, $, $$, trapTab } = FolioNav.dom;
  const icon = (n, c) => FolioNav.icons.icon(n, c);
  let scrim = null;

  function close(restore = true) {
    if (!scrim) return;
    const { el, opener } = scrim;
    scrim = null;
    el.remove();
    if (restore && opener?.isConnected) opener.focus();
  }

  function open({ entries, recents, onChoose }) {
    if (scrim) return;
    FolioNav.overlays.close();
    const el = document.createElement("div");
    el.className = "palette-scrim";
    el.innerHTML = `<div class="palette" role="dialog" aria-modal="true" aria-label="Search pages">
<div class="palette-head">${icon("search")}<input type="text" role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-label="Search pages" placeholder="Go to a page…" autocomplete="off" spellcheck="false"><button type="button" class="kbd" data-esc aria-label="Close search">Esc</button></div>
<div class="palette-list" id="pal-list" role="listbox" aria-label="Pages"></div>
<div class="palette-foot"><span><span class="kbd">↑</span> <span class="kbd">↓</span> to move</span><span><span class="kbd">↵</span> to open</span><span>Only pages you can open are listed.</span></div></div>`;
    document.body.append(el);
    scrim = { el, opener: document.activeElement };
    const input = $("input", el);
    const list = $(".palette-list", el);
    let selected = 0;
    let shown = [];

    const mark = (text, q) => FolioNav.search.highlight(text, q).map(([chunk, hit]) => (hit ? `<mark>${esc(chunk)}</mark>` : esc(chunk))).join("");

    function draw() {
      const q = input.value;
      const results = FolioNav.search.search(entries, q).map((r) => r.entry);
      const sections = [];
      if (!q.trim()) {
        const recent = recents.map((id) => entries.find((e) => e.id === id)).filter(Boolean).slice(0, 4);
        if (recent.length) sections.push(["Recent", recent]);
        for (const e of results) {
          let section = sections.find(([name]) => name === e.group);
          if (!section) sections.push((section = [e.group, []]));
          section[1].push(e);
        }
      } else if (results.length) sections.push([`${results.length} ${results.length === 1 ? "result" : "results"}`, results]);

      shown = [];
      list.innerHTML = sections.map(([name, rows], s) => `<div role="group" aria-labelledby="pal-s${s}"><div class="float-title" id="pal-s${s}">${esc(name)}</div>${rows.map((e) => {
        const i = shown.push(e) - 1;
        return `<div class="palette-opt" role="option" id="pal-o${i}" data-i="${i}">${icon(e.icon || "compass")}<span class="grow">${mark(e.label, q)}</span><span class="where">${esc([e.group, ...e.trail].join(" / "))}</span></div>`;
      }).join("")}</div>`).join("") || `<div class="empty"><h2 class="empty-title">No page matches “${esc(q.trim())}”</h2><p>Try another word, or ask your administrator if you expected to see it.</p></div>`;
      select(0);
    }

    function select(i) {
      selected = shown.length ? (i + shown.length) % shown.length : 0;
      $$(".palette-opt", list).forEach((o) => o.setAttribute("aria-selected", String(Number(o.dataset.i) === selected)));
      const active = $(`#pal-o${selected}`, list);
      if (active) { input.setAttribute("aria-activedescendant", active.id); active.scrollIntoView({ block: "nearest" }); }
      else input.removeAttribute("aria-activedescendant");
    }

    const choose = (i) => { const entry = shown[i]; if (!entry) return; close(false); onChoose(entry); };

    input.addEventListener("input", draw);
    el.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); select(selected + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); select(selected - 1); }
      else if (e.key === "Enter" && e.target === input) { e.preventDefault(); choose(selected); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
      else trapTab(e, el);
    });
    list.addEventListener("pointermove", (e) => { const o = e.target.closest(".palette-opt"); if (o && Number(o.dataset.i) !== selected) select(Number(o.dataset.i)); });
    el.addEventListener("click", (e) => {
      const o = e.target.closest(".palette-opt");
      if (o) choose(Number(o.dataset.i));
      else if (e.target === el || e.target.closest("[data-esc]")) close();
    });
    draw();
    input.focus();
  }

  FolioNav.palette = { open, close, get isOpen() { return Boolean(scrim); } };
})(globalThis);
