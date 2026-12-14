/** Money movement: payments, invoices, failures and refunds. */
import { chart } from "../components/charts.js";
import { rangeBounds, rangeControl } from "../components/daterange.js";
import { perform } from "../components/overlays.js";
import { dataTable, presetFilters } from "../components/table.js";
import { button, callout, emptyState, identity, kv, linkTabs, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions, timeline } from "../components/ui.js";
import { admin, business, failedInvoices, ownerOf, subscription } from "../selectors.js";
import { store } from "../store.js";
import { DEMO_NOW, date, dateTime, money, monthLabel, number, relative } from "../utils/format.js";
import { html } from "../utils/html.js";
import { refundTransaction, refundable, retryPayment } from "./shared/billing-actions.js";

const sum = (list, key = "amount") => list.reduce((t, x) => t + x[key], 0);
const businessOptions = () => [...store.state.businesses].sort((a, b) => a.name.localeCompare(b.name)).map((b) => [b.id, b.name]);
const invoiceById = (id) => store.state.invoices.find((i) => i.id === id);

const tabs = (active) => linkTabs([
  { id: "transactions", label: "Transactions", href: "#/billing" },
  { id: "invoices", label: "Invoices", href: "#/billing/invoices" },
  { id: "failed", label: "Failed payments", href: "#/billing/failed", count: failedInvoices().length },
  { id: "refunds", label: "Refunds", href: "#/billing/refunds", count: store.state.refunds.length },
], active, "Billing sections");

const header = (actions) => pageHeader({ title: "Billing & Transactions", description: "Payments collected by the platform. A failed payment does not suspend a business by itself.", actions });
const crumbs = (label) => (label ? [["Billing & Transactions", "#/billing"], [label]] : [["Billing & Transactions"]]);

export function transactionsPage({ query }) {
  const s = store.state;
  const range = rangeBounds("billing", "30");
  const inRange = s.transactions.filter((t) => range.contains(t.at));
  const collected = sum(inRange.filter((t) => t.status !== "failed"));
  const refunded = sum(s.refunds.filter((r) => range.contains(r.at)));
  const failed = inRange.filter((t) => t.status === "failed");
  const months = Array.from({ length: 12 }, (_, i) => new Date(Date.UTC(DEMO_NOW.getUTCFullYear(), DEMO_NOW.getUTCMonth() - (11 - i), 1)));
  const perMonth = months.map((m) => {
    const key = m.toISOString().slice(0, 7);
    return Math.round(sum(s.transactions.filter((t) => t.status !== "failed" && t.at.startsWith(key))) - sum(s.refunds.filter((r) => r.at.startsWith(key))));
  });

  const config = {
    id: "transactions",
    label: "Transactions",
    rows: s.transactions.map((t) => ({ ...t, business: business(t.businessId), invoice: invoiceById(t.invoiceId) })),
    exportName: "transactions",
    pageSize: 10,
    defaultSort: { key: "at", dir: "desc" },
    search: { placeholder: "Search business, invoice or reference", text: (r) => `${r.business.name} ${r.invoice.number} ${r.providerRef} ${r.id}` },
    filters: [
      { key: "status", label: "Payment status", options: statusOptions("payment"), value: (r) => r.status },
      { key: "provider", label: "Provider", options: [["Stripe", "Stripe"], ["Bank transfer", "Bank transfer"]], value: (r) => r.provider },
      { key: "business", label: "Business", options: businessOptions(), value: (r) => r.businessId },
    ],
    dateFilter: { label: "Date", value: (r) => r.at },
    rowHref: (r) => `#/billing/invoices/${r.invoiceId}`,
    rowName: (r) => r.id,
    columns: [
      { key: "business", label: "Business", hideable: false, className: "max-md", sort: (r) => r.business.name, csv: (r) => r.business.name, render: (r) => identity(r.business.name, r.method, { href: `#/businesses/${r.businessId}`, square: true }) },
      { key: "invoice", label: "Invoice", sort: (r) => r.invoice.number, csv: (r) => r.invoice.number, render: (r) => html`<a href="#/billing/invoices/${r.invoiceId}">${r.invoice.number}</a>` },
      { key: "amount", label: "Amount", num: true, sort: (r) => r.amount, csv: (r) => r.amount.toFixed(2), render: (r) => money(r.amount, { cents: true }) },
      { key: "status", label: "Payment", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("payment", r.status) },
      { key: "provider", label: "Provider", sort: (r) => r.provider, csv: (r) => r.provider, render: (r) => r.provider },
      { key: "ref", label: "Reference", hidden: true, csv: (r) => r.providerRef, render: (r) => html`<span class="mono">${r.providerRef}</span>` },
      { key: "at", label: "Date", sort: (r) => r.at, csv: (r) => r.at, render: (r) => html`<span class="nowrap">${date(r.at)}</span>` },
    ],
    rowActions: (r) => [
      { label: "View invoice", icon: "receipt", href: `#/billing/invoices/${r.invoiceId}` },
      { label: "Refund", icon: "undo-2", permission: "billing.refund", disabled: !refundable(r), onSelect: () => refundTransaction(r.id) },
      r.status === "failed" && r.invoice.status === "open" && { label: "Retry payment", icon: "rotate-cw", permission: "billing.refund", onSelect: () => retryPayment(r.invoiceId) },
    ],
  };
  presetFilters(config.id, config, query);
  const table = dataTable(config);

  return {
    title: "Transactions",
    crumbs: crumbs(),
    html: html`${header(rangeControl("billing", "30"))}
      ${metricStrip([
        { label: "Collected", value: money(collected), hint: range.label },
        { label: "Refunded", value: money(refunded), hint: range.label },
        { label: "Failed attempts", value: number(failed.length), hint: `${money(sum(failed))} attempted`, href: "#/billing/failed" },
        { label: "Outstanding now", value: money(sum(failedInvoices())), hint: `${failedInvoices().length} open invoices`, href: "#/billing/failed" },
      ])}
      ${panel({ title: "Net revenue collected", description: "Payments less refunds, by calendar month. This month is incomplete.", body: chart({ type: "bar", size: "sm", labels: months.map((m) => monthLabel(m.toISOString())), series: [{ label: "Net revenue", data: perMonth }], format: (n) => money(n), axis: (n) => (n >= 1000 ? `$${n / 1000}k` : `$${n}`), summary: "Net revenue collected per month over the last 12 months" }) })}
      ${tabs("transactions")}
      ${table.html}`,
    mount: table.mount,
  };
}

export function invoicesPage() {
  const table = dataTable({
    id: "invoices",
    label: "Invoices",
    rows: store.state.invoices.map((i) => ({ ...i, business: business(i.businessId) })),
    exportName: "invoices",
    defaultSort: { key: "issued", dir: "desc" },
    search: { placeholder: "Search invoice or business", text: (r) => `${r.number} ${r.business.name}` },
    filters: [
      { key: "status", label: "Status", options: statusOptions("invoice"), value: (r) => r.status },
      { key: "business", label: "Business", options: businessOptions(), value: (r) => r.businessId },
    ],
    dateFilter: { label: "Issued", value: (r) => r.issuedAt },
    rowHref: (r) => `#/billing/invoices/${r.id}`,
    rowName: (r) => r.number,
    columns: [
      { key: "number", label: "Invoice", hideable: false, sort: (r) => r.number, csv: (r) => r.number, render: (r) => html`<a class="medium" href="#/billing/invoices/${r.id}">${r.number}</a>` },
      { key: "business", label: "Business", sort: (r) => r.business.name, csv: (r) => r.business.name, render: (r) => r.business.name },
      { key: "desc", label: "Description", sort: (r) => r.description, csv: (r) => r.description, render: (r) => r.description },
      { key: "amount", label: "Amount", num: true, sort: (r) => r.amount, csv: (r) => r.amount.toFixed(2), render: (r) => money(r.amount, { cents: true }) },
      { key: "status", label: "Status", sort: (r) => r.status, csv: (r) => r.status, render: (r) => statusBadge("invoice", r.status) },
      { key: "issued", label: "Issued", sort: (r) => r.issuedAt, csv: (r) => r.issuedAt.slice(0, 10), render: (r) => html`<span class="nowrap">${date(r.issuedAt)}</span>` },
      { key: "due", label: "Due", sort: (r) => r.dueAt, csv: (r) => r.dueAt.slice(0, 10), render: (r) => html`<span class="nowrap">${date(r.dueAt)}</span>` },
    ],
    rowActions: (r) => [{ label: "View invoice", icon: "receipt", href: `#/billing/invoices/${r.id}` }, { label: "View business", icon: "building-2", href: `#/businesses/${r.businessId}` }],
  });
  return { title: "Invoices", crumbs: crumbs("Invoices"), html: html`${header()}${tabs("invoices")}${table.html}`, mount: table.mount };
}

export function invoiceDetailPage({ params }) {
  const invoice = invoiceById(params.id);
  if (!invoice) return { title: "Invoice not found", crumbs: [["Billing & Transactions", "#/billing"], ["Not found"]], html: notFoundState("Invoice", "#/billing/invoices") };
  const b = business(invoice.businessId);
  const sub = subscription(invoice.subscriptionId);
  const payments = store.state.transactions.filter((t) => t.invoiceId === invoice.id);
  const refunds = store.state.refunds.filter((r) => r.invoiceId === invoice.id);
  const paid = payments.find((t) => refundable(t) > 0);

  return {
    title: `Invoice ${invoice.number}`,
    crumbs: [["Billing & Transactions", "#/billing"], ["Invoices", "#/billing/invoices"], [invoice.number]],
    html: html`${pageHeader({
      title: `Invoice ${invoice.number}`, badges: statusBadge("invoice", invoice.status), description: `${b.name}, issued ${date(invoice.issuedAt)}`,
      actions: html`${button({ label: "Download", icon: "download", action: "download" })}${button({ label: "Email copy", icon: "send", action: "send", permission: "billing.refund" })}
        ${invoice.status === "open" ? button({ label: "Retry payment", icon: "rotate-cw", variant: "primary", action: "retry", permission: "billing.refund" }) : ""}
        ${paid ? button({ label: "Refund", icon: "undo-2", variant: "danger-soft", action: "refund", arg: paid.id, permission: "billing.refund" }) : ""}`,
    })}
      <div class="grid cols-main align-start">
        <div class="stack">
          ${panel({ title: "Lines", flush: true, body: html`<table class="table stack-table"><thead><tr><th scope="col">Description</th><th scope="col">Period</th><th scope="col" class="col-num">Amount</th></tr></thead><tbody>
            <tr><td class="cell-primary">${invoice.description}</td><td data-label="Period" class="nowrap">${date(invoice.periodStart)} – ${date(invoice.periodEnd)}</td><td data-label="Amount" class="col-num">${money(invoice.subtotal, { cents: true })}</td></tr>
            ${invoice.discount ? html`<tr><td class="cell-primary">Coupon ${sub.couponCode}</td><td></td><td data-label="Amount" class="col-num">−${money(invoice.discount, { cents: true })}</td></tr>` : ""}
            <tr class="total"><td class="cell-primary strong">Total</td><td></td><td data-label="Amount" class="col-num strong">${money(invoice.amount, { cents: true })}</td></tr></tbody></table>` })}
          ${panel({ title: "Payment attempts", body: timeline([...payments].reverse().map((t) => ({ icon: t.status === "failed" ? "x" : "check", tone: t.status === "failed" ? "danger" : "success", title: html`${money(t.amount, { cents: true })} ${statusBadge("payment", t.status)}`, meta: `${dateTime(t.at)} · ${t.provider} · ${t.method} · ${t.providerRef}${t.failureReason ? ` · ${t.failureReason}` : ""}` }))) })}
        </div>
        <div class="stack">
          ${panel({ title: "Billed to", body: kv([["Business", html`<a href="#/businesses/${b.id}">${b.name}</a>`], ["Contact", ownerOf(b.id).email], ["Location", `${b.city}, ${b.country}`], ["Subscription", html`<a href="#/subscriptions/${sub.id}">${sub.id}</a>`], ["Due", date(invoice.dueAt)]]) })}
          ${panel({ title: "Refunds", flush: true, body: refunds.length ? html`<ul class="list">${refunds.map((r) => html`<li><span class="grow"><span class="medium">${money(r.amount, { cents: true })}</span><span class="xsmall muted block">${r.reason} · ${admin(r.by)?.name}, ${date(r.at)}</span></span></li>`)}</ul>` : emptyState({ icon: "undo-2", title: "No refunds" }) })}
        </div>
      </div>`,
    actions: {
      retry: () => retryPayment(invoice.id),
      refund: (id) => refundTransaction(id),
      download: () => perform(() => {}, "Invoice download simulated", "A real system would produce a PDF."),
      send: () => perform(() => store.update(() => store.audit({ action: "invoice.emailed", resourceType: "invoice", resourceId: invoice.id, businessId: b.id })), "Invoice sent", `Simulated: no email leaves this prototype.`),
    },
  };
}

export function failedPaymentsPage() {
  const rows = failedInvoices().map((i) => {
    const attempts = store.state.transactions.filter((t) => t.invoiceId === i.id && t.status === "failed");
    return { ...i, business: business(i.businessId), attempts: attempts.length, reason: attempts.at(-1)?.failureReason ?? "—", last: attempts.at(-1)?.at ?? i.issuedAt };
  });
  const table = dataTable({
    id: "failed",
    label: "Failed payments",
    rows,
    defaultSort: { key: "last", dir: "desc" },
    search: { placeholder: "Search business or invoice", text: (r) => `${r.business.name} ${r.number}` },
    empty: { icon: "circle-check", title: "No unpaid invoices", text: "Every issued invoice has been collected." },
    rowHref: (r) => `#/billing/invoices/${r.id}`,
    rowName: (r) => r.number,
    columns: [
      { key: "business", label: "Business", hideable: false, sort: (r) => r.business.name, render: (r) => identity(r.business.name, r.number, { href: `#/billing/invoices/${r.id}`, square: true }) },
      { key: "amount", label: "Amount", num: true, sort: (r) => r.amount, render: (r) => money(r.amount, { cents: true }) },
      { key: "reason", label: "Last failure", sort: (r) => r.reason, render: (r) => r.reason },
      { key: "attempts", label: "Attempts", num: true, sort: (r) => r.attempts, render: (r) => r.attempts },
      { key: "last", label: "Last tried", sort: (r) => r.last, render: (r) => relative(r.last) },
      { key: "biz", label: "Business status", sort: (r) => r.business.status, render: (r) => statusBadge("business", r.business.status) },
    ],
    rowActions: (r) => [
      { label: "Retry payment", icon: "rotate-cw", permission: "billing.refund", onSelect: () => retryPayment(r.id) },
      { label: "View invoice", icon: "receipt", href: `#/billing/invoices/${r.id}` },
      { label: "View subscription", icon: "repeat", href: `#/subscriptions/${r.subscriptionId}` },
    ],
  });
  return {
    title: "Failed payments",
    crumbs: crumbs("Failed payments"),
    html: html`${header()}${tabs("failed")}${callout("neutral", "info", html`<span class="small">Retries run automatically on days ${store.state.settings.subscriptions.retrySchedule}. After a ${store.state.settings.subscriptions.gracePeriodDays}-day grace period the subscription stays past due until someone decides.</span>`)}${table.html}`,
    mount: table.mount,
  };
}

export function refundsPage() {
  const table = dataTable({
    id: "refunds",
    label: "Refunds",
    rows: store.state.refunds.map((r) => ({ ...r, business: business(r.businessId), invoice: invoiceById(r.invoiceId) })),
    exportName: "refunds",
    defaultSort: { key: "at", dir: "desc" },
    search: { placeholder: "Search business, invoice or reason", text: (r) => `${r.business.name} ${r.invoice.number} ${r.reason}` },
    dateFilter: { label: "Date", value: (r) => r.at },
    empty: { icon: "undo-2", title: "No refunds yet" },
    rowHref: (r) => `#/billing/invoices/${r.invoiceId}`,
    rowName: (r) => r.id,
    columns: [
      { key: "business", label: "Business", hideable: false, sort: (r) => r.business.name, csv: (r) => r.business.name, render: (r) => identity(r.business.name, r.invoice.number, { href: `#/billing/invoices/${r.invoiceId}`, square: true }) },
      { key: "amount", label: "Amount", num: true, sort: (r) => r.amount, csv: (r) => r.amount.toFixed(2), render: (r) => money(r.amount, { cents: true }) },
      { key: "reason", label: "Reason", sort: (r) => r.reason, csv: (r) => r.reason, render: (r) => r.reason },
      { key: "by", label: "Issued by", sort: (r) => admin(r.by)?.name, csv: (r) => admin(r.by)?.name, render: (r) => admin(r.by)?.name },
      { key: "at", label: "Date", sort: (r) => r.at, csv: (r) => r.at.slice(0, 10), render: (r) => html`<span class="nowrap">${date(r.at)}</span>` },
    ],
  });
  return { title: "Refunds", crumbs: crumbs("Refunds"), html: html`${header()}${tabs("refunds")}${table.html}`, mount: table.mount };
}
