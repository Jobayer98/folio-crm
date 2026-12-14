// Settings → Customization → Navigation. Edits a draft of the workspace overrides; nothing changes for anyone
// until it is saved. The draft can only express labels, order, group and visibility (see sanitizeOverrides).
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const { esc, $, $$ } = FolioNav.dom;
  const icon = (n, c) => FolioNav.icons.icon(n, c);

  const stable = (v) => JSON.stringify(v, (_, o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))) : o));

  const REASON = { plan: "Not in this plan", module: "Module is off for this workspace", flag: "Feature is switched off", parent: "Its parent is unavailable" };

  /**
   * `env`: registry, groups, saved, fullContext (every permission, this workspace's plan and flags), roles
   * [[key, label]], previewRole, previewContext(roleKey), previewInfo(roleKey), onSave(overrides), onReset.
   */
  function mount(container, env) {
    const clean = (o) => FolioNav.validator.sanitizeOverrides(o, env.registry, env.groups);
    let saved = clean(env.saved);
    let draft = structuredClone(saved);
    let previewRole = env.previewRole;
    let drag = null;

    const resolve = (context) => FolioNav.resolver.resolve({ registry: env.registry, groups: env.groups, context, overrides: draft, prefs: null });
    const isDirty = () => stable(clean(draft)) !== stable(saved);
    const patch = (bag, id) => (draft[bag][id] ||= {});

    function editorState() {
      const model = resolve(env.fullContext);
      const groups = env.groups
        .filter((g) => g.region === "scroll")
        .map((g) => ({ ...g, systemLabel: g.label, label: draft.groups[g.id]?.label ?? g.label, order: draft.groups[g.id]?.order ?? g.order }))
        .sort(FolioNav.tree.byOrder);
      const tree = FolioNav.tree.buildTree(model.items);
      const used = new Set([...env.registry.map((i) => i.groupId), ...tree.map((n) => n.groupId)]);
      return { model, tree, groups: groups.filter((g) => used.has(g.id)) };
    }

    function row(node, siblings, index, groups) {
      const off = node.workspaceHidden;
      const name = node.systemLabel;
      const fixed = node.customizable === false;
      const value = draft.items[node.id]?.label ?? node.label;
      const visibility = fixed || node.essential
        ? `<span class="mg-fixed" title="${node.essential ? "Essential pages cannot be hidden" : "Managed by Folio"}">${icon("lock", "ico-sm")}${node.essential ? "Essential" : "Fixed"}</span>`
        : `<span class="switch"><span>${off ? "Hidden" : "Shown"}</span><button type="button" role="switch" aria-checked="${!off}" data-mg="toggle" data-id="${esc(node.id)}" aria-label="Show ${esc(node.label)}"></button></span>`;
      const move = node.depth === 1 && !fixed
        ? `<select class="select" data-mg="group" data-id="${esc(node.id)}" aria-label="Group for ${esc(node.label)}">${groups.map((g) => `<option value="${g.id}"${g.id === node.groupId ? " selected" : ""}>${esc(g.label)}</option>`).join("")}</select>`
        : "";
      const arrows = fixed ? "" : `<span class="mg-moves"><button type="button" class="sb-iconbtn" data-mg="up" data-id="${esc(node.id)}" aria-label="Move ${esc(node.label)} up"${index === 0 ? " disabled" : ""}>${icon("arrow-up", "ico-sm")}</button><button type="button" class="sb-iconbtn" data-mg="down" data-id="${esc(node.id)}" aria-label="Move ${esc(node.label)} down"${index === siblings.length - 1 ? " disabled" : ""}>${icon("arrow-down", "ico-sm")}</button></span>`;
      const html = `<div class="mg-row depth-${node.depth}${off ? " is-off" : ""}" data-row="${esc(node.id)}"${fixed ? "" : ' draggable="true"'}>
<span class="grip" aria-hidden="true">${fixed ? "" : icon("grip-vertical", "ico-sm")}</span>${node.icon ? icon(node.icon) : ""}
<span class="mg-name"><input class="input" data-mg="label" data-id="${esc(node.id)}" value="${esc(value)}" maxlength="${FolioNav.validator.LABEL_MAX}" placeholder="${esc(name)}" aria-label="Name of ${esc(name)}"${fixed ? " disabled" : ""}>${node.path ? `<span class="mg-path" title="The address cannot be changed">${esc(node.path)}</span>` : ""}</span>
${move}${arrows}<span class="mg-vis">${visibility}</span></div>`;
      const kids = node.children.filter((c) => c.type !== "divider");
      return html + kids.map((c, i) => row(c, kids, i, groups)).join("");
    }

    function editor() {
      const { model, tree, groups } = editorState();
      const panels = groups.map((g, gi) => {
        const items = tree.filter((n) => n.groupId === g.id);
        return `<section class="panel mg-group" data-group-panel="${g.id}">
<div class="mg-group-head" draggable="true" data-drag-group="${g.id}"><span class="grip" aria-hidden="true">${icon("grip-vertical", "ico-sm")}</span>
<input class="input" data-mg="group-label" data-id="${g.id}" value="${esc(g.label)}" maxlength="${FolioNav.validator.LABEL_MAX}" placeholder="${esc(g.systemLabel)}" aria-label="Name of the ${esc(g.systemLabel)} group"><span class="grow"></span>
<button type="button" class="sb-iconbtn" data-mg="group-up" data-id="${g.id}" aria-label="Move ${esc(g.label)} group up"${gi === 0 ? " disabled" : ""}>${icon("arrow-up", "ico-sm")}</button>
<button type="button" class="sb-iconbtn" data-mg="group-down" data-id="${g.id}" aria-label="Move ${esc(g.label)} group down"${gi === groups.length - 1 ? " disabled" : ""}>${icon("arrow-down", "ico-sm")}</button></div>
${items.length ? items.map((n, i) => row(n, items, i, groups)).join("") : `<p class="panel-body muted mg-locked">No pages here, so people will not see this group. Drag a page in, or use its group menu.</p>`}</section>`;
      }).join("");
      const missing = [...model.excluded.values()].filter((x) => REASON[x.stage] && !x.item.parentId);
      const locked = missing.length
        ? `<section class="panel mg-group"><div class="mg-group-head"><h2 class="panel-title">Not available in this workspace</h2></div>${missing.map((x) => `<div class="mg-row mg-locked">${icon("lock", "ico-sm subtle")}<span class="mg-name">${esc(x.item.label)}</span><span class="subtle">${REASON[x.stage]}</span></div>`).join("")}</section>`
        : "";
      return panels + locked;
    }

    function preview() {
      const context = env.previewContext(previewRole);
      const model = resolve(context);
      const view = { preview: true, collapsed: false, density: "comfortable", currentPath: "", trail: new Set(), idPrefix: "pv-", isGroupOpen: () => true, isItemOpen: (id) => previewOpen.has(id) };
      const frame = $(".mg-frame", container);
      frame.innerHTML = FolioNav.sidebar.render({ model, view, info: env.previewInfo(previewRole) });
      // Only the submenus work in a preview; the rest must not look or tab like live controls.
      $$(".sb-head, .sb-foot, .sb-heading", frame).forEach((el) => { el.inert = true; });
    }
    const previewOpen = new Set();

    function status() {
      const dirty = isDirty();
      const el = $("[data-mg-status]", container);
      el.textContent = dirty ? "Unsaved changes. Only the preview shows them." : "Everyone in this workspace sees the saved layout.";
      el.classList.toggle("is-dirty", dirty);
      $$("[data-mg=save], [data-mg=discard]", container).forEach((b) => { b.disabled = !dirty; });
    }

    function draw() {
      const scroller = container.closest(".view");
      const top = scroller?.scrollTop;
      const at = document.activeElement?.closest?.("[data-mg]");
      const key = at && { mg: at.dataset.mg, id: at.dataset.id };
      $(".mg-editor", container).innerHTML = editor();
      preview();
      status();
      if (scroller) scroller.scrollTop = top;
      if (key?.id) {
        const again = $(`[data-mg="${key.mg}"][data-id="${key.id}"]`, container);
        (again && !again.disabled ? again : $(`[data-id="${key.id}"]:not([disabled])`, container))?.focus();
      }
    }

    /** Puts `id` among the siblings of `targetId` (or at the end of a group), renumbering that list. */
    function place(id, { targetId, after, groupId }) {
      const { model } = editorState();
      const byId = new Map(model.items.map((i) => [i.id, i]));
      const moving = byId.get(id);
      const target = targetId ? byId.get(targetId) : null;
      if (!moving || moving.customizable === false || (target && target.id === id)) return;
      const parentId = target ? target.parentId : undefined;
      if ((moving.parentId || "") !== (parentId || "")) return; // a page stays under its own parent
      const toGroup = target ? target.groupId : groupId;
      const list = model.items.filter((i) => (i.parentId || "") === (parentId || "") && i.groupId === toGroup && i.id !== id && i.type !== "divider").sort(FolioNav.tree.byOrder);
      const index = target ? list.findIndex((i) => i.id === targetId) + (after ? 1 : 0) : list.length;
      list.splice(index, 0, moving);
      list.forEach((item, i) => { if (item.customizable !== false) patch("items", item.id).order = (i + 1) * 10; });
      if (!moving.parentId) patch("items", id).groupId = toGroup;
      draw();
    }

    function placeGroup(id, targetIndex) {
      const ids = editorState().groups.map((g) => g.id);
      const from = ids.indexOf(id);
      if (from < 0 || targetIndex < 0 || targetIndex >= ids.length) return;
      ids.splice(targetIndex, 0, ...ids.splice(from, 1));
      ids.forEach((g, i) => { patch("groups", g).order = (i + 1) * 10; });
      draw();
    }

    function step(id, delta) {
      const { model } = editorState();
      const me = model.items.find((i) => i.id === id);
      const list = model.items.filter((i) => (i.parentId || "") === (me.parentId || "") && i.groupId === me.groupId && i.type !== "divider").sort(FolioNav.tree.byOrder);
      const other = list[list.findIndex((i) => i.id === id) + delta];
      if (other) place(id, { targetId: other.id, after: delta > 0 });
    }

    function setLabel(bag, id, value, system) {
      const p = patch(bag, id);
      if (value.trim() && value.trim() !== system) p.label = value;
      else delete p.label;
      preview();
      status();
    }

    const roleOptions = env.roles.map(([k, l]) => `<option value="${k}"${k === previewRole ? " selected" : ""}>${esc(l)}</option>`).join("");
    container.innerHTML = `<div class="page page-work"><div class="page-head"><div><h1 tabindex="-1">Navigation</h1><p>Rename, reorder, hide and regroup the sidebar for everyone in this workspace. Permissions and plan limits always apply.</p></div></div>
<div class="mg"><div><div class="mg-bar"><span class="grow" data-mg-status role="status"></span>
<button type="button" class="btn btn-ghost btn-sm" data-mg="reset">${icon("rotate-ccw")}Reset to defaults</button>
<button type="button" class="btn btn-secondary btn-sm" data-mg="discard">Discard</button>
<button type="button" class="btn btn-primary btn-sm" data-mg="save">Save for everyone</button></div>
<div class="mg-editor"></div></div>
<aside class="mg-preview" aria-label="Live preview"><label class="label" for="mg-role">Preview as</label><select class="select" id="mg-role">${roleOptions}</select><div class="mg-frame shell-preview"></div><p class="hint">Personal pins and hidden pages are not part of this preview.</p></aside></div></div>`;

    container.onclick = (e) => {
      const sub = e.target.closest(".mg-frame [data-submenu]");
      if (sub) { previewOpen.has(sub.dataset.id) ? previewOpen.delete(sub.dataset.id) : previewOpen.add(sub.dataset.id); preview(); return; }
      const b = e.target.closest("button[data-mg]");
      if (!b) return;
      const { mg, id } = b.dataset;
      if (mg === "toggle") {
        const p = patch("items", id);
        if (p.hidden) delete p.hidden; else p.hidden = true;
        draw();
      } else if (mg === "up" || mg === "down") step(id, mg === "up" ? -1 : 1);
      else if (mg === "group-up" || mg === "group-down") placeGroup(id, editorState().groups.findIndex((g) => g.id === id) + (mg === "group-up" ? -1 : 1));
      else if (mg === "reset") { draft = { groups: {}, items: {} }; draw(); FolioNav.overlays.toast("System defaults loaded. Save to apply them."); }
      else if (mg === "discard") { draft = structuredClone(saved); draw(); }
      else if (mg === "save") {
        saved = clean(draft);
        draft = structuredClone(saved);
        env.onSave(saved);
        draw();
        FolioNav.overlays.toast("Navigation saved for this workspace.");
      }
    };
    container.oninput = (e) => {
      const input = e.target.closest("input[data-mg]");
      if (input) setLabel(input.dataset.mg === "group-label" ? "groups" : "items", input.dataset.id, input.value, input.placeholder);
    };
    container.onchange = (e) => {
      if (e.target.id === "mg-role") { previewRole = e.target.value; preview(); return; }
      const sel = e.target.closest("select[data-mg=group]");
      if (sel) place(sel.dataset.id, { groupId: sel.value });
      const input = e.target.closest("input[data-mg]");
      if (input) draw(); // refresh group menus and button labels once the edit is finished
    };

    const clearMarks = () => $$(".drop-before, .drop-after, .dragging", container).forEach((el) => el.classList.remove("drop-before", "drop-after", "dragging"));
    const afterHalf = (e, el) => e.clientY > el.getBoundingClientRect().top + el.offsetHeight / 2;
    container.ondragstart = (e) => {
      const r = e.target.closest("[data-row]");
      const g = e.target.closest("[data-drag-group]");
      drag = r ? { type: "item", id: r.dataset.row } : g ? { type: "group", id: g.dataset.dragGroup } : null;
      if (!drag) return;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", drag.id);
      (r || g).classList.add("dragging");
    };
    const dropTarget = (e) => {
      if (!drag) return null;
      if (drag.type === "group") return e.target.closest("[data-group-panel]");
      return e.target.closest("[data-row]") || e.target.closest("[data-group-panel]");
    };
    container.ondragover = (e) => {
      const t = dropTarget(e);
      if (!t) return;
      e.preventDefault();
      $$(".drop-before, .drop-after", container).forEach((el) => el.classList.remove("drop-before", "drop-after"));
      t.classList.add(afterHalf(e, t) ? "drop-after" : "drop-before");
    };
    container.ondrop = (e) => {
      const t = dropTarget(e);
      if (!t) return;
      e.preventDefault();
      const after = afterHalf(e, t);
      const moving = drag;
      drag = null;
      clearMarks();
      if (moving.type === "group") {
        const ids = editorState().groups.map((g) => g.id);
        const from = ids.indexOf(moving.id);
        let to = ids.indexOf(t.dataset.groupPanel) + (after ? 1 : 0);
        if (from < to) to -= 1;
        placeGroup(moving.id, to);
      } else if (t.dataset.row) place(moving.id, { targetId: t.dataset.row, after });
      else place(moving.id, { groupId: t.dataset.groupPanel });
    };
    container.ondragend = () => { drag = null; clearMarks(); };

    draw();

    return {
      isDirty,
      /** Applies an edit from outside (used by the demo scenarios). */
      edit(fn) { fn(draft); draw(); },
      destroy() { container.onclick = container.oninput = container.onchange = container.ondragstart = container.ondragover = container.ondrop = container.ondragend = null; },
    };
  }

  FolioNav.manage = { mount };
})(globalThis);
