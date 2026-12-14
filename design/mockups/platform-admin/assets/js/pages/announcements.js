/** In-product announcements to all businesses, chosen businesses or subscribers of chosen plans. */
import { input, multiPick, radioCards, textarea, validateForm, readValues } from "../components/forms.js";
import { confirmAction, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { button, callout, icon, identity, kv, notFoundState, pageHeader, panel, statusBadge, statusOptions } from "../components/ui.js";
import { business, plan, subscriptionOf } from "../selectors.js";
import { newId, store } from "../store.js";
import { dateTime, now, nowIso, plural } from "../utils/format.js";
import { html, setHtml } from "../utils/html.js";

const find = (id) => store.state.announcements.find((a) => a.id === id);

function reach(audience) {
  const live = store.state.businesses.filter((b) => b.status === "active");
  if (audience.type === "all") return live.length;
  if (audience.type === "businesses") return live.filter((b) => audience.ids.includes(b.id)).length;
  return live.filter((b) => audience.ids.includes(subscriptionOf(b.id).planId)).length;
}

function audienceText(audience) {
  if (audience.type === "all") return "All businesses";
  const names = audience.ids.map((id) => (audience.type === "plans" ? plan(id)?.name : business(id)?.name)).filter(Boolean);
  if (!names.length) return "Nobody chosen";
  return audience.type === "plans" ? `Plans: ${names.join(", ")}` : names.length > 2 ? `${names.length} businesses` : names.join(", ");
}

const banner = (a) => html`<div class="banner" data-priority="${a.priority}">${icon(a.priority === "critical" ? "triangle-alert" : a.priority === "important" ? "circle-alert" : "megaphone")}<div class="grow"><strong>${a.title || "Title"}</strong><p>${a.body || "Message"}</p></div><span aria-hidden="true">${icon("x", "muted")}</span></div>`;

function archive(id) {
  const a = find(id);
  confirmAction({
    title: "Archive this announcement?",
    confirmLabel: "Archive",
    tone: "warning",
    impact: [a.status === "published" ? "It disappears from the CRM for everyone who has not dismissed it." : "It will never be shown.", "It stays in this list."],
    onConfirm: () => {
      store.update(() => {
        const record = find(id);
        const before = record.status;
        Object.assign(record, { status: "archived", updatedAt: nowIso() });
        store.audit({ action: "announcement.archived", resourceType: "announcement", resourceId: id, before: { status: before }, after: { status: "archived" } });
      });
      toast("Announcement archived");
    },
  });
}

function publish(id) {
  const a = find(id);
  const later = new Date(a.publishAt) > now() && a.status === "draft";
  const count = reach(a.audience);
  confirmAction({
    title: later ? "Schedule this announcement?" : "Publish now?",
    confirmLabel: later ? "Schedule" : "Publish now",
    tone: a.priority === "critical" ? "danger" : "warning",
    impact: [`Shown to members of ${plural(count, "business", "businesses")}.`, later ? `Appears ${dateTime(a.publishAt)}.` : "Appears on their next page load."],
    extra: banner(a),
    onConfirm: () => {
      store.update(() => {
        const record = find(id);
        const before = record.status;
        Object.assign(record, { status: later ? "scheduled" : "published", publishAt: later ? record.publishAt : nowIso(), updatedAt: nowIso() });
        store.audit({ action: later ? "announcement.scheduled" : "announcement.published", resourceType: "announcement", resourceId: id, before: { status: before }, after: { status: record.status, reach: count } });
      });
      toast(later ? "Announcement scheduled" : "Announcement published", { detail: `${plural(count, "business", "businesses")} reached.` });
    },
  });
}

const actionsFor = (a) => [
  { label: "View", icon: "arrow-right", href: `#/announcements/${a.id}` },
  a.status !== "archived" && { label: "Edit", icon: "pencil", href: `#/announcements/${a.id}/edit`, permission: "content.manage" },
  (a.status === "draft" || a.status === "scheduled") && { label: "Publish now", icon: "rocket", permission: "content.manage", onSelect: () => publish(a.id) },
  a.status !== "archived" && { label: "Archive", icon: "archive", danger: true, permission: "content.manage", onSelect: () => archive(a.id) },
].filter(Boolean);

export function announcementsPage() {
  const table = dataTable({
    id: "announcements",
    label: "Announcements",
    rows: store.state.announcements,
    defaultSort: { key: "publish", dir: "desc" },
    search: { placeholder: "Search announcements", text: (r) => `${r.title} ${r.body}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("announcement"), value: (r) => r.status },
      { key: "priority", label: "Priority", options: [["info", "Information"], ["important", "Important"], ["critical", "Critical"]], value: (r) => r.priority },
    ],
    empty: { icon: "megaphone", title: "No announcements", action: button({ label: "New announcement", href: "#/announcements/new", variant: "primary" }) },
    rowHref: (r) => `#/announcements/${r.id}`,
    rowName: (r) => r.title,
    columns: [
      { key: "title", label: "Announcement", hideable: false, className: "max-md", sort: (r) => r.title, render: (r) => identity(r.title, r.body, { href: `#/announcements/${r.id}`, noAvatar: true }) },
      { key: "priority", label: "Priority", sort: (r) => ["info", "important", "critical"].indexOf(r.priority), render: (r) => statusBadge("priority", r.priority) },
      { key: "audience", label: "Audience", className: "max-sm", sort: (r) => audienceText(r.audience), render: (r) => html`<span class="truncate" title="${audienceText(r.audience)}">${audienceText(r.audience)}</span>` },
      { key: "status", label: "Status", sort: (r) => r.status, render: (r) => statusBadge("announcement", r.status) },
      { key: "publish", label: "Publish date", sort: (r) => r.publishAt, render: (r) => html`<span class="nowrap">${dateTime(r.publishAt)}</span>` },
    ],
    rowActions: actionsFor,
  });
  return { title: "Announcements", crumbs: [["Announcements"]], html: html`${pageHeader({ title: "Announcements", description: "Messages shown inside the CRM to the businesses you choose.", actions: button({ label: "New announcement", icon: "plus", variant: "primary", href: "#/announcements/new", permission: "content.manage" }) })}${table.html}`, mount: table.mount };
}

export function announcementDetailPage({ params }) {
  const a = find(params.id);
  if (!a) return { title: "Announcement not found", crumbs: [["Announcements", "#/announcements"], ["Not found"]], html: notFoundState("Announcement", "#/announcements") };
  return {
    title: a.title,
    crumbs: [["Announcements", "#/announcements"], [a.title]],
    html: html`${pageHeader({ title: a.title, badges: statusBadge("announcement", a.status), actions: html`
        ${a.status === "archived" ? "" : button({ label: "Edit", icon: "pencil", href: `#/announcements/${a.id}/edit`, permission: "content.manage" })}
        ${a.status === "draft" || a.status === "scheduled" ? button({ label: a.status === "draft" && new Date(a.publishAt) > now() ? "Schedule" : "Publish now", icon: "rocket", variant: "primary", action: "publish", permission: "content.manage" }) : ""}
        ${a.status === "archived" ? "" : button({ label: "Archive", icon: "archive", variant: "danger-soft", action: "archive", permission: "content.manage" })}` })}
      <div class="grid cols-main align-start">
        ${panel({ title: "Preview in the CRM", body: banner(a) })}
        ${panel({ title: "Delivery", body: kv([["Priority", statusBadge("priority", a.priority)], ["Audience", audienceText(a.audience)], ["Reach", plural(reach(a.audience), "business", "businesses")], ["Publish", dateTime(a.publishAt)], ["Expires", a.expiresAt ? dateTime(a.expiresAt) : "When archived"], ["Created by", a.createdBy], ["Last change", dateTime(a.updatedAt)]]) })}
      </div>`,
    actions: { publish: () => publish(a.id), archive: () => archive(a.id) },
  };
}

const localValue = (iso) => (iso ? iso.slice(0, 16) : "");

export function announcementEditorPage({ params }) {
  const existing = params.id ? find(params.id) : null;
  if (params.id && (!existing || existing.status === "archived")) return { title: "Announcement not found", crumbs: [["Announcements", "#/announcements"], ["Not found"]], html: notFoundState("Editable announcement", "#/announcements") };
  const a = existing ?? { title: "", body: "", priority: "info", audience: { type: "all", ids: [] }, publishAt: null, expiresAt: null, status: "draft" };
  const title = existing ? "Edit announcement" : "New announcement";
  const isLive = a.status === "published";
  let form = null;

  const audienceOf = (v) => ({ type: v.audienceType, ids: v.audienceType === "businesses" ? v.businesses : v.audienceType === "plans" ? v.plans : [] });
  const collect = () => {
    const v = readValues(form);
    return { title: v.title, body: v.body, priority: v.priority, audience: audienceOf(v), publishAt: v.timing === "later" && v.publishAt ? `${v.publishAt}:00Z` : null, expiresAt: v.expiresAt ? `${v.expiresAt}:00Z` : null, timing: v.timing };
  };

  const save = () => {
    const values = validateForm(form, (v) => ({
      ...(v.audienceType === "businesses" && !v.businesses.length ? { businesses: "Choose at least one business." } : {}),
      ...(v.audienceType === "plans" && !v.plans.length ? { plans: "Choose at least one plan." } : {}),
      ...(!isLive && v.timing === "later" && v.publishAt && new Date(`${v.publishAt}:00Z`) <= now() ? { publishAt: "Choose a time in the future." } : {}),
      ...(v.expiresAt && new Date(`${v.expiresAt}:00Z`) <= (v.timing === "later" && v.publishAt ? new Date(`${v.publishAt}:00Z`) : now()) ? { expiresAt: "Must be after it is published." } : {}),
    }));
    if (!values) return null;
    const data = collect();
    const id = existing?.id ?? newId("ann");
    const record = { title: data.title, body: data.body, priority: data.priority, audience: data.audience, expiresAt: data.expiresAt, updatedAt: nowIso(), ...(isLive ? {} : { publishAt: data.publishAt ?? nowIso(), status: "draft" }) };
    const ok = perform(() => store.update((state) => {
      if (existing) Object.assign(find(id), record);
      else state.announcements.unshift({ id, createdAt: nowIso(), createdBy: store.admin().name, ...record });
      store.audit({ action: existing ? "announcement.updated" : "announcement.created", resourceType: "announcement", resourceId: id, after: { title: record.title, audience: record.audience.type } });
    }), isLive ? "Announcement updated" : "Draft saved");
    return ok ? { id, timing: data.timing } : null;
  };

  return {
    title,
    crumbs: [["Announcements", "#/announcements"], ...(existing ? [[existing.title, `#/announcements/${existing.id}`]] : []), [existing ? "Edit" : "New"]],
    html: html`${pageHeader({ title, description: "Keep it short. Members see the title and message at the top of the CRM." })}
      ${a.status === "scheduled" ? callout("info", "calendar", html`<span class="small">Saving returns this to draft. Schedule it again afterwards.</span>`) : ""}
      <div class="grid cols-main align-start">
        <form class="stack" novalidate>
          ${panel({ title: "Message", body: html`<div class="stack">
            ${input({ name: "title", label: "Title", required: true, value: a.title, attrs: 'maxlength="70"' })}
            ${textarea({ name: "body", label: "Message", required: true, value: a.body, rows: 3, attrs: 'maxlength="240"', hint: "Up to 240 characters." })}
            ${radioCards({ name: "priority", legend: "Priority", required: true, value: a.priority, options: [["info", "Information", "Dismissible notice"], ["important", "Important", "Highlighted notice"], ["critical", "Critical", "Stays until archived"]] })}</div>` })}
          ${panel({ title: "Audience", body: html`<div class="stack">
            ${radioCards({ name: "audienceType", legend: "Who sees it", required: true, value: a.audience.type, options: [["all", "All businesses"], ["businesses", "Selected businesses"], ["plans", "By plan"]] })}
            <div data-audience="businesses">${multiPick({ name: "businesses", legend: "Businesses", selected: a.audience.ids, options: [...store.state.businesses].sort((x, y) => x.name.localeCompare(y.name)).map((b) => [b.id, b.name]) })}</div>
            <div data-audience="plans">${multiPick({ name: "plans", legend: "Plans", selected: a.audience.ids, options: store.state.plans.filter((p) => p.status === "active").map((p) => [p.id, p.name]) })}</div></div>` })}
          ${panel({ title: "Timing", description: "Times are UTC", body: html`<div class="stack">
            ${isLive ? html`<p class="small secondary">Already published ${dateTime(a.publishAt)}.</p>` : radioCards({ name: "timing", legend: "Publish", required: true, value: a.publishAt && new Date(a.publishAt) > now() ? "later" : "now", options: [["now", "Immediately"], ["later", "At a set time"]] })}
            <div class="form-grid">
              ${isLive ? "" : html`<div data-timing>${input({ name: "publishAt", label: "Publish at", type: "datetime-local", value: a.publishAt && new Date(a.publishAt) > now() ? localValue(a.publishAt) : "" })}</div>`}
              ${input({ name: "expiresAt", label: "Expires at", type: "datetime-local", value: localValue(a.expiresAt), hint: "Optional." })}
            </div></div>` })}
        </form>
        <div class="stack sticky">
          ${panel({ title: "Preview", body: html`<div class="stack" data-preview></div>` })}
          <div class="row-wrap">${button({ label: isLive ? "Save changes" : "Save draft", action: "save" })}${isLive ? "" : button({ label: "Review and publish", icon: "rocket", variant: "primary", action: "publish" })}</div>
        </div>
      </div>`,
    mount: (root) => {
      form = root.querySelector("form");
      const update = () => {
        const data = collect();
        for (const node of form.querySelectorAll("[data-audience]")) node.hidden = node.dataset.audience !== data.audience.type;
        const timing = form.querySelector("[data-timing]");
        if (timing) {
          timing.hidden = data.timing !== "later";
          form.elements.publishAt.required = data.timing === "later";
        }
        setHtml(root.querySelector("[data-preview]"), html`${banner(data)}<p class="small muted">Reaches ${plural(reach(data.audience), "business", "businesses")}.</p>`);
      };
      form.addEventListener("input", update);
      form.addEventListener("change", update);
      form.addEventListener("submit", (event) => event.preventDefault());
      update();
    },
    actions: {
      save: () => {
        const result = save();
        if (result) location.hash = `#/announcements/${result.id}`;
      },
      publish: () => {
        const result = save();
        if (!result) return;
        location.hash = `#/announcements/${result.id}`;
        setTimeout(() => publish(result.id), 0);
      },
    },
  };
}
