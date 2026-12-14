/**
 * Data table with search, multi-select and date filters, sorting, column visibility,
 * pagination, CSV export and a row menu. Its view state is kept per table id, so it survives
 * re-renders and Back. On narrow screens rows become labelled cards (see responsive.css).
 */
import { store } from "../store.js";
import { $, debounce, downloadCsv, on } from "../utils/dom.js";
import { number, now } from "../utils/format.js";
import { html, raw, setHtml } from "../utils/html.js";
import { closeMenu, openMenu, openPopover, toast } from "./overlays.js";
import { button, emptyState, icon } from "./ui.js";

const views = new Map();
export const resetTableState = () => views.clear();

export const DATE_PRESETS = [["", "Any time"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last 12 months"], ["custom", "Custom range"]];

const fresh = (config) => ({ q: "", filters: {}, sort: config.defaultSort ?? null, page: 1, pageSize: config.pageSize ?? 10, date: "", from: "", to: "" });

/** Lets a link such as #/jobs?status=dead open a table already filtered. */
export function presetFilters(tableId, config, query) {
  const wanted = (config.filters ?? []).filter((f) => query.get(f.key));
  if (!wanted.length) return;
  const state = fresh(config);
  for (const filter of wanted) state.filters[filter.key] = query.get(filter.key).split(",");
  views.set(tableId, state);
}

export function dataTable(config) {
  if (!views.has(config.id)) views.set(config.id, fresh(config));
  const state = views.get(config.id);
  const hidden = () => new Set(store.prefs.hiddenColumns[config.id] ?? config.columns.filter((c) => c.hidden).map((c) => c.key));

  const filtered = () => {
    let rows = config.rows;
    const q = state.q.trim().toLowerCase();
    if (q && config.search) rows = rows.filter((row) => config.search.text(row).toLowerCase().includes(q));
    for (const filter of config.filters ?? []) {
      const chosen = state.filters[filter.key];
      if (chosen?.length) rows = rows.filter((row) => chosen.includes(String(filter.value(row))));
    }
    if (config.dateFilter && state.date) {
      const value = config.dateFilter.value;
      if (state.date === "custom") {
        rows = rows.filter((row) => {
          const day = String(value(row) ?? "").slice(0, 10);
          return (!state.from || day >= state.from) && (!state.to || day <= state.to);
        });
      } else {
        const since = now().getTime() - Number(state.date) * 86_400_000;
        rows = rows.filter((row) => new Date(value(row)).getTime() >= since);
      }
    }
    const column = config.columns.find((c) => c.key === state.sort?.key);
    if (column?.sort) {
      const direction = state.sort.dir === "asc" ? 1 : -1;
      rows = [...rows].sort((a, b) => {
        const [x, y] = [column.sort(a), column.sort(b)];
        return (typeof x === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""))) * direction;
      });
    }
    return rows;
  };

  const isFiltered = () => state.q || state.date || Object.values(state.filters).some((v) => v.length);

  const body = () => {
    const rows = filtered();
    const columns = config.columns.filter((c) => !hidden().has(c.key));
    const pages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    state.page = Math.min(state.page, pages);
    const slice = rows.slice((state.page - 1) * state.pageSize, state.page * state.pageSize);

    if (!rows.length) {
      return isFiltered()
        ? emptyState({ icon: "search-x", title: "No matches", text: "Nothing fits the current search and filters.", action: button({ label: "Clear search and filters", attrs: 'data-t="clear"' }) })
        : emptyState(config.empty ?? { title: "Nothing here yet" });
    }

    const head = html`<thead><tr>${columns.map((c) => {
      const active = state.sort?.key === c.key;
      const sortState = active ? (state.sort.dir === "asc" ? "ascending" : "descending") : "none";
      return html`<th scope="col" class="${c.num ? "col-num" : ""}" ${c.sort ? html`aria-sort="${sortState}"` : ""}>${c.sort ? html`<button type="button" class="th-sort" data-t="sort" data-key="${c.key}">${c.label}${icon(active ? (state.sort.dir === "asc" ? "arrow-up" : "arrow-down") : "chevrons-up-down")}</button>` : c.label}</th>`;
    })}${config.rowActions ? html`<th scope="col" class="col-actions"><span class="sr-only">Actions</span></th>` : ""}</tr></thead>`;

    const cells = slice.map((row) => {
      const href = config.rowHref?.(row);
      return html`<tr ${href ? html`data-href="${href}"` : ""}>${columns.map((c, i) => html`<td data-label="${c.label}" class="${c.num ? "col-num" : ""} ${c.className ?? ""} ${i === 0 ? "cell-primary" : ""}">${c.render(row)}</td>`)}${config.rowActions ? html`<td class="col-actions"><button type="button" class="btn btn-ghost btn-icon btn-sm" data-t="menu" data-row="${row.id}" aria-haspopup="menu" aria-expanded="false" aria-label="Actions for ${config.rowName?.(row) ?? row.id}">${icon("ellipsis")}</button></td>` : ""}</tr>`;
    });

    const from = (state.page - 1) * state.pageSize + 1;
    const around = Array.from({ length: pages }, (_, i) => i + 1).filter((p) => p === 1 || p === pages || Math.abs(p - state.page) <= 1);
    const pageButtons = around.map((p, i) => html`${i && p - around[i - 1] > 1 ? html`<span aria-hidden="true">…</span>` : ""}<button type="button" class="btn btn-sm" data-t="page" data-page="${p}" ${p === state.page ? raw('aria-current="page"') : ""} aria-label="Page ${p}">${p}</button>`);

    return html`<div class="table-wrap" tabindex="0" role="region" aria-label="${config.label}"><table class="table stack-table"><caption class="sr-only">${config.label}</caption>${head}<tbody>${cells}</tbody></table></div>
      <div class="pager"><span aria-live="polite">${number(from)}–${number(from + slice.length - 1)} of ${number(rows.length)}${isFiltered() ? ` (filtered from ${number(config.rows.length)})` : ""}</span>
        <div class="row-wrap"><label class="row">Rows <select class="select" data-t="size">${[10, 25, 50].map((n) => html`<option ${n === state.pageSize ? raw("selected") : ""}>${n}</option>`)}</select></label>
        <div class="pages"><button type="button" class="btn btn-sm" data-t="page" data-page="${state.page - 1}" aria-label="Previous page" ${state.page === 1 ? raw("disabled") : ""}>${icon("chevron-left")}</button>${pageButtons}<button type="button" class="btn btn-sm" data-t="page" data-page="${state.page + 1}" aria-label="Next page" ${state.page === pages ? raw("disabled") : ""}>${icon("chevron-right")}</button></div></div></div>`;
  };

  const filterButton = (filter) => {
    const count = state.filters[filter.key]?.length ?? 0;
    return html`<button type="button" class="btn btn-sm filter-btn" data-t="filter" data-key="${filter.key}" data-active="${count > 0}" aria-haspopup="dialog" aria-expanded="false">${icon("list-filter")}${filter.label}${count ? html`<span class="count">${count}</span>` : ""}</button>`;
  };

  const markup = () => html`<div class="panel table-panel" data-table="${config.id}">
    <div class="toolbar">
      ${config.search ? html`<label class="search input-icon">${icon("search")}<span class="sr-only">${config.search.placeholder}</span><input class="input" type="search" data-t="search" value="${state.q}" placeholder="${config.search.placeholder}"></label>` : ""}
      ${(config.filters ?? []).map(filterButton)}
      ${config.dateFilter ? html`<span class="daterange"><label><span class="sr-only">${config.dateFilter.label}</span><select class="select" data-t="date">${DATE_PRESETS.map(([v, l]) => html`<option value="${v}" ${v === state.date ? raw("selected") : ""}>${v ? `${config.dateFilter.label}: ${l.toLowerCase()}` : `${config.dateFilter.label}: any time`}</option>`)}</select></label>
        ${state.date === "custom" ? html`<label><span class="sr-only">From</span><input class="input" type="date" data-t="from" value="${state.from}"></label><span class="muted">to</span><label><span class="sr-only">To</span><input class="input" type="date" data-t="to" value="${state.to}"></label>` : ""}</span>` : ""}
      ${isFiltered() ? button({ label: "Clear", variant: "ghost", size: "sm", attrs: 'data-t="clear"' }) : ""}
      <span class="spacer"></span>
      ${config.columns.some((c) => c.hideable !== false) ? button({ label: "Columns", icon: "columns-3", size: "sm", attrs: 'data-t="columns" aria-haspopup="dialog" aria-expanded="false"' }) : ""}
      ${config.exportName ? button({ label: "Export", icon: "download", size: "sm", attrs: 'data-t="export"' }) : ""}
    </div>
    <div data-t="body">${body()}</div>
  </div>`;

  /** Attaches behaviour to the rendered table. `root` must contain the markup above. */
  const mount = (root) => {
    const el = $(`[data-table="${config.id}"]`, root);
    if (!el) return;
    const redrawBody = () => setHtml($('[data-t="body"]', el), body());
    // The toolbar is redrawn when its own content changes, keeping focus on the same control.
    const redraw = (focus) => {
      const holder = document.createElement("div");
      setHtml(holder, markup());
      el.replaceChildren(...holder.firstElementChild.childNodes);
      if (focus) $(focus, el)?.focus();
    };
    const hadFilters = () => Boolean($('.toolbar [data-t="clear"]', el));
    const syncClear = (focus) => (hadFilters() !== Boolean(isFiltered()) ? redraw(focus) : redrawBody());

    const search = debounce(() => {
      const input = $('[data-t="search"]', el);
      const caret = input.selectionStart;
      state.q = input.value;
      state.page = 1;
      if (hadFilters() !== Boolean(isFiltered())) {
        redraw('[data-t="search"]');
        $('[data-t="search"]', el).setSelectionRange(caret, caret);
      } else redrawBody();
    }, 120);

    on(el, "input", '[data-t="search"]', search);
    on(el, "change", '[data-t="date"]', (_e, node) => {
      state.date = node.value;
      state.page = 1;
      redraw('[data-t="date"]');
    });
    on(el, "change", '[data-t="from"], [data-t="to"]', (_e, node) => {
      state[node.dataset.t] = node.value;
      state.page = 1;
      syncClear(`[data-t="${node.dataset.t}"]`);
    });
    on(el, "change", '[data-t="size"]', (_e, node) => {
      state.pageSize = Number(node.value);
      state.page = 1;
      redrawBody();
      $('[data-t="size"]', el)?.focus();
    });

    on(el, "click", '[data-t="clear"]', () => {
      Object.assign(state, { q: "", filters: {}, date: "", from: "", to: "", page: 1 });
      redraw('[data-t="search"]');
    });
    on(el, "click", '[data-t="sort"]', (_e, node) => {
      const { key } = node.dataset;
      state.sort = { key, dir: state.sort?.key === key && state.sort.dir === "asc" ? "desc" : "asc" };
      redrawBody();
      $(`[data-t="sort"][data-key="${key}"]`, el)?.focus();
    });
    on(el, "click", '[data-t="page"]', (_e, node) => {
      state.page = Number(node.dataset.page);
      redrawBody();
      ($('[data-t="page"][aria-current="page"]', el) ?? el).focus();
    });
    on(el, "click", "tbody tr[data-href]", (event, node) => {
      if (event.target.closest("a, button, input, label, select") || window.getSelection().toString()) return;
      location.hash = node.dataset.href.slice(1);
    });
    on(el, "click", '[data-t="menu"]', (_e, node) => {
      const row = config.rows.find((r) => String(r.id) === node.dataset.row);
      openMenu(node, config.rowActions(row));
    });

    on(el, "click", '[data-t="filter"]', (_e, node) => {
      const filter = config.filters.find((f) => f.key === node.dataset.key);
      const chosen = new Set(state.filters[filter.key] ?? []);
      openPopover(node, html`<div class="menu-label">${filter.label}</div>${filter.options.map(([v, l]) => html`<label class="menu-item" role="menuitemcheckbox" aria-checked="${chosen.has(String(v))}"><input type="checkbox" value="${v}" ${chosen.has(String(v)) ? raw("checked") : ""}>${l}</label>`)}`, {
        label: `Filter by ${filter.label}`,
        onMount: (popover) => {
          popover.addEventListener("change", (event) => {
            const box = event.target;
            box.closest("label").setAttribute("aria-checked", box.checked);
            if (box.checked) chosen.add(box.value);
            else chosen.delete(box.value);
            state.filters[filter.key] = [...chosen];
            state.page = 1;
            // Update the button in place so the popover stays anchored to it.
            const count = chosen.size;
            node.dataset.active = String(count > 0);
            setHtml(node, html`${icon("list-filter")}${filter.label}${count ? html`<span class="count">${count}</span>` : ""}`);
            redrawBody();
            const toolbarClear = hadFilters();
            if (isFiltered() && !toolbarClear) node.parentElement.querySelector(".spacer").insertAdjacentHTML("beforebegin", String(button({ label: "Clear", variant: "ghost", size: "sm", attrs: 'data-t="clear"' })));
            else if (!isFiltered() && toolbarClear) $('.toolbar [data-t="clear"]', el).remove();
          });
        },
      });
    });

    on(el, "click", '[data-t="columns"]', (_e, node) => {
      openPopover(node, html`<div class="menu-label">Show columns</div>${config.columns.map((c, i) => html`<label class="menu-item"><input type="checkbox" value="${c.key}" ${hidden().has(c.key) ? "" : raw("checked")} ${c.hideable === false || i === 0 ? raw("disabled") : ""}>${c.label}</label>`)}`, {
        label: "Choose columns",
        onMount: (popover) => {
          popover.addEventListener("change", (event) => {
            const set = hidden();
            if (event.target.checked) set.delete(event.target.value);
            else set.add(event.target.value);
            store.setPref("hiddenColumns", { ...store.prefs.hiddenColumns, [config.id]: [...set] }, { silent: true });
            redrawBody();
          });
        },
      });
    });

    on(el, "click", '[data-t="export"]', () => {
      closeMenu();
      if (store.prefs.fail) {
        toast("Export failed", { tone: "danger", detail: "The file was not created. Turn off “Simulate failures” and try again." });
        return;
      }
      const columns = config.columns.filter((c) => !hidden().has(c.key) && c.csv);
      const rows = filtered();
      downloadCsv(`${config.exportName}.csv`, [columns.map((c) => c.label), ...rows.map((row) => columns.map((c) => c.csv(row)))]);
      toast("Export ready", { detail: `${rows.length} rows written to ${config.exportName}.csv` });
    });
  };

  return { html: markup(), mount };
}
