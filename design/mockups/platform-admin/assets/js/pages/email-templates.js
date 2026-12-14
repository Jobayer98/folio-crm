/** System email templates: the platform's own messages, not customers' marketing templates. */
import { input, textarea } from "../components/forms.js";
import { confirmAction, openDrawer, openModal, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { badge, button, callout, identity, notFoundState, pageHeader, panel, statusBadge } from "../components/ui.js";
import { SAMPLE_VALUES } from "../data/platform.js";
import { store } from "../store.js";
import { date, nowIso, relative } from "../utils/format.js";
import { html, raw, setHtml } from "../utils/html.js";

const find = (id) => store.state.templates.find((t) => t.id === id);
const CATEGORIES = ["Account", "Invitations", "Subscriptions", "Security", "Support"];

export function templatesPage() {
  const table = dataTable({
    id: "templates",
    label: "System email templates",
    rows: store.state.templates,
    pageSize: 25,
    defaultSort: { key: "category", dir: "asc" },
    search: { placeholder: "Search name or subject", text: (r) => `${r.name} ${r.subject} ${r.key}` },
    filters: [{ key: "category", label: "Category", options: CATEGORIES.map((c) => [c, c]), value: (r) => r.category }],
    rowHref: (r) => `#/email-templates/${r.id}`,
    rowName: (r) => r.name,
    columns: [
      { key: "name", label: "Template", hideable: false, sort: (r) => r.name, render: (r) => identity(r.name, r.subject, { href: `#/email-templates/${r.id}`, noAvatar: true }) },
      { key: "category", label: "Category", sort: (r) => `${r.category} ${r.name}`, render: (r) => badge(r.category, "plain") },
      { key: "status", label: "Status", sort: (r) => (r.draft ? "draft" : "published"), render: (r) => statusBadge("template", r.draft ? "draft" : "published") },
      { key: "version", label: "Version", num: true, sort: (r) => r.version, render: (r) => `v${r.version}` },
      { key: "updated", label: "Published", sort: (r) => r.updatedAt, render: (r) => html`<span class="nowrap">${date(r.updatedAt)}</span>` },
      { key: "by", label: "By", sort: (r) => r.updatedBy, render: (r) => r.updatedBy },
    ],
    rowActions: (r) => [{ label: "Edit template", icon: "pencil", href: `#/email-templates/${r.id}` }],
  });
  return { title: "System Email Templates", crumbs: [["System Email Templates"]], html: html`${pageHeader({ title: "System Email Templates", description: "Messages the platform sends on its own behalf. Businesses cannot edit these." })}${table.html}`, mount: table.mount };
}

/** Plain-text body to preview blocks: paragraphs, one link style and {{variables}}. */
function render(text, allowed) {
  const value = (name) => (allowed.includes(name) ? SAMPLE_VALUES[name] : null);
  const inline = (chunk) => chunk.split(/(\{\{\s*[\w.]+\s*\}\}|\[[^\]]+\]\([^)]+\))/g).map((part) => {
    const variable = part.match(/^\{\{\s*([\w.]+)\s*\}\}$/);
    if (variable) return value(variable[1]) ?? html`<mark class="bad-var">${part}</mark>`;
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) return html`<span class="mail-link">${inline(link[1])}</span>`;
    return part;
  });
  return text.split(/\n{2,}/).map((block) => html`<p>${block.split("\n").map((l, i) => html`${i ? raw("<br>") : ""}${inline(l)}`)}</p>`);
}

const unknownVariables = (subject, body, allowed) => [...new Set([...`${subject}\n${body}`.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]).filter((v) => !allowed.includes(v)))];

let previewMode = "desktop";

export function templateDetailPage({ params }) {
  const t = find(params.id);
  if (!t) return { title: "Template not found", crumbs: [["System Email Templates", "#/email-templates"], ["Not found"]], html: notFoundState("Template", "#/email-templates") };
  const current = t.draft ?? t;
  const canEdit = store.can("content.manage");
  const branding = store.state.settings.branding;
  const email = store.state.settings.email;

  const preview = (subject, body) => html`<div class="mail" data-mode="${previewMode}">
    <div class="mail-meta"><div><span class="muted">From</span> ${email.senderName} &lt;${email.senderAddress}&gt;</div><div><span class="muted">Subject</span> <strong>${render(subject, t.variables).map((p) => raw(String(p).replace(/^<p>|<\/p>$/g, "")))}</strong></div></div>
    <div class="mail-body"><div class="mail-brand"><span class="logo-tile" aria-hidden="true"><span class="logo-mark"></span></span><strong>${branding.productName}</strong></div>${render(body, t.variables)}<p class="mail-footer">${branding.emailFooter}</p></div></div>`;

  let form = null;
  let lastField = null;
  const values = () => ({ subject: form.elements.subject.value.trim(), body: form.elements.body.value.trim() });

  /** Returns the draft if it can be saved, otherwise explains why not. */
  const checked = () => {
    const { subject, body } = values();
    if (!subject || !body) return toast("Subject and body are required", { tone: "danger" }) ?? null;
    const unknown = unknownVariables(subject, body, t.variables);
    if (unknown.length) return toast("Unknown variable", { tone: "danger", detail: `${unknown.map((u) => `{{${u}}}`).join(", ")} is not available in this template.` }) ?? null;
    return { subject, body };
  };

  const saveDraft = () => {
    const next = checked();
    if (!next) return false;
    if (next.subject === t.subject && next.body === t.body && !t.draft) {
      toast("Nothing has changed", { tone: "info" });
      return false;
    }
    return perform(() => store.update(() => {
      find(t.id).draft = { ...next, by: store.admin().name, at: nowIso() };
      store.audit({ action: "email_template.draft_saved", resourceType: "email_template", resourceId: t.id });
    }), "Draft saved", "Customers still receive the published version.");
  };

  return {
    title: t.name,
    crumbs: [["System Email Templates", "#/email-templates"], [t.name]],
    html: html`${pageHeader({ title: t.name, badges: statusBadge("template", t.draft ? "draft" : "published"), description: `${t.category} · version ${t.version}, published ${date(t.updatedAt)} by ${t.updatedBy}`,
      actions: html`${button({ label: "Send test", icon: "send", action: "test", permission: "content.manage" })}${button({ label: "Save draft", action: "save", permission: "content.manage" })}${button({ label: "Publish", icon: "rocket", variant: "primary", action: "publish", permission: "content.manage" })}` })}
      ${t.draft ? callout("warning", "pencil", html`<strong>Unpublished changes</strong> <span class="secondary">by ${t.draft.by}, ${relative(t.draft.at)}. The published version is still being sent.</span>`, button({ label: "Discard draft", size: "sm", action: "discard", permission: "content.manage" })) : ""}
      <div class="grid template-grid align-start">
        <div class="stack">
          ${panel({ title: "Content", body: html`<form class="stack" novalidate>
            ${input({ name: "subject", label: "Subject", required: true, value: current.subject, attrs: `maxlength="150" ${canEdit ? "" : "readonly"}` })}
            ${textarea({ name: "body", label: "Body", required: true, value: current.body, rows: 14, attrs: canEdit ? "" : "readonly", hint: "Blank line for a new paragraph. [Button text]({{action.url}}) makes the button." })}
            <div><div class="section-title">Insert variable</div><div class="chips">${t.variables.map((v) => html`<button type="button" class="chip chip-btn" data-variable="${v}" ${canEdit ? "" : raw("disabled")}>{{${v}}}</button>`)}</div></div>
          </form>` })}
          ${panel({ title: "Version history", flush: true, body: html`<ul class="list">${t.versions.map((v) => html`<li><span class="grow"><span class="medium">v${v.version}</span> <span class="muted small">${v.note}</span><span class="xsmall muted block">${date(v.publishedAt)} · ${v.by}</span></span>${v.version === t.version ? badge("Current", "success") : ""}${button({ label: "View", size: "sm", action: "view", arg: v.version })}</li>`)}</ul>` })}
        </div>
        ${panel({ title: "Preview", description: "With sample values", actions: html`<div class="segmented" role="group" aria-label="Preview width"><button type="button" data-preview-mode="desktop" aria-pressed="${previewMode === "desktop"}">Desktop</button><button type="button" data-preview-mode="mobile" aria-pressed="${previewMode === "mobile"}">Mobile</button></div>`, body: html`<div data-preview>${preview(current.subject, current.body)}</div>`, className: "preview-panel" })}
      </div>`,
    mount: (root) => {
      form = root.querySelector("form");
      const redraw = () => setHtml(root.querySelector("[data-preview]"), preview(values().subject, values().body));
      form.addEventListener("input", redraw);
      form.addEventListener("submit", (event) => event.preventDefault());
      form.addEventListener("focusin", (event) => {
        if (event.target.matches("input, textarea")) lastField = event.target;
      });
      form.addEventListener("click", (event) => {
        const chip = event.target.closest("[data-variable]");
        if (!chip) return;
        const field = lastField ?? form.elements.body;
        field.setRangeText(`{{${chip.dataset.variable}}}`, field.selectionStart, field.selectionEnd, "end");
        field.focus();
        redraw();
      });
      root.querySelector(".preview-panel").addEventListener("click", (event) => {
        const mode = event.target.closest("[data-preview-mode]")?.dataset.previewMode;
        if (!mode) return;
        previewMode = mode;
        for (const b of root.querySelectorAll("[data-preview-mode]")) b.setAttribute("aria-pressed", String(b.dataset.previewMode === mode));
        redraw();
      });
    },
    actions: {
      save: saveDraft,
      test: () => {
        const next = checked();
        if (!next) return;
        openModal({
          title: "Send a test email",
          description: "Sent with sample values. In this prototype nothing leaves your browser.",
          submitLabel: "Send test",
          pendingLabel: "Sending…",
          body: input({ name: "to", label: "Recipient", type: "email", required: true, value: store.admin().email, hint: "Only platform administrator addresses (@folio.example)." }),
          rules: (v) => (v.to && !v.to.endsWith("@folio.example") ? { to: "Test emails can only go to an @folio.example address." } : {}),
          onSubmit: ({ to }) => toast("Test email sent (simulated)", { detail: to }),
        });
      },
      publish: () => {
        const next = checked();
        if (!next) return;
        if (next.subject === t.subject && next.body === t.body) {
          toast("Nothing to publish", { tone: "info", detail: "The content matches the current version." });
          return;
        }
        confirmAction({
          title: `Publish ${t.name} v${t.version + 1}?`,
          confirmLabel: "Publish",
          tone: "warning",
          impact: ["Every email of this type uses the new content from now.", `Version ${t.version} stays in history and can be restored.`],
          extra: input({ name: "note", label: "What changed", required: true, attrs: 'maxlength="120"' }),
          onConfirm: ({ note }) => {
            store.update(() => {
              const record = find(t.id);
              record.version += 1;
              Object.assign(record, next, { draft: null, updatedAt: nowIso(), updatedBy: store.admin().name });
              record.versions.unshift({ version: record.version, ...next, publishedAt: nowIso(), by: store.admin().name, note });
              store.audit({ action: "email_template.published", resourceType: "email_template", resourceId: t.id, reason: note, before: { version: record.version - 1 }, after: { version: record.version } });
            });
            toast(`Version ${t.version} published`);
          },
        });
      },
      discard: () => perform(() => store.update(() => {
        find(t.id).draft = null;
      }), "Draft discarded"),
      view: (number_) => {
        const v = t.versions.find((x) => String(x.version) === number_);
        const overlay = openDrawer({
          title: `Version ${v.version}`,
          subtitle: `${date(v.publishedAt)} · ${v.by} · ${v.note}`,
          body: preview(v.subject, v.body),
          footer: canEdit && v.version !== t.version ? html`<button type="button" class="btn btn-primary" data-restore>Restore as draft</button>` : null,
        });
        overlay.querySelector("[data-restore]")?.addEventListener("click", () => {
          overlay.querySelector("[data-close]").click();
          perform(() => store.update(() => {
            find(t.id).draft = { subject: v.subject, body: v.body, by: store.admin().name, at: nowIso() };
          }), `Version ${v.version} restored as a draft`, "Publish it to start sending it.");
        });
      },
    },
  };
}
