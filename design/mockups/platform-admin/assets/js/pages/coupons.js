/** Coupons: discounts applied to subscription invoices. */
import { input, multiPick, radioCards, select, validateForm } from "../components/forms.js";
import { confirmAction, perform, toast } from "../components/overlays.js";
import { dataTable } from "../components/table.js";
import { button, callout, emptyState, identity, kv, metricStrip, notFoundState, pageHeader, panel, statusBadge, statusOptions } from "../components/ui.js";
import { business, coupon, couponDuration, couponStatus, couponValue, plan, redemptionsOf } from "../selectors.js";
import { newId, store } from "../store.js";
import { date, money, nowIso, number } from "../utils/format.js";
import { html, raw } from "../utils/html.js";

const discountGiven = (code) => store.state.invoices.filter((i) => i.discount && redemptionsOf(code).some((s) => s.id === i.subscriptionId)).reduce((t, i) => t + i.discount, 0);
const planNames = (ids) => ids.map((id) => plan(id)?.name).filter(Boolean).join(", ");

function setEnabled(id, enabled) {
  const c = coupon(id);
  const apply = () => store.update((state) => {
    state.coupons.find((x) => x.id === id).status = enabled ? "active" : "disabled";
    store.audit({ action: enabled ? "coupon.enabled" : "coupon.disabled", resourceType: "coupon", resourceId: id, after: { status: enabled ? "active" : "disabled" } });
  });
  if (enabled) return perform(apply, `${c.code} enabled`);
  return confirmAction({
    title: `Disable ${c.code}?`, confirmLabel: "Disable coupon", danger: true,
    impact: ["No one can redeem it from now.", `${redemptionsOf(c.code).length} subscriptions that already use it keep their discount.`],
    onConfirm: () => {
      apply();
      toast(`${c.code} disabled`);
    },
  });
}

const rowActions = (c) => [
  { label: "View usage", icon: "arrow-right", href: `#/coupons/${c.id}` },
  { label: "Edit", icon: "pencil", href: `#/coupons/${c.id}/edit`, permission: "coupons.manage" },
  c.status === "disabled" ? { label: "Enable", icon: "circle-play", permission: "coupons.manage", onSelect: () => setEnabled(c.id, true) } : { label: "Disable", icon: "ban", danger: true, permission: "coupons.manage", onSelect: () => setEnabled(c.id, false) },
];

export function couponsPage() {
  const rows = store.state.coupons.map((c) => ({ ...c, state: couponStatus(c), used: redemptionsOf(c.code).length }));
  const table = dataTable({
    id: "coupons",
    label: "Coupons",
    rows,
    exportName: "coupons",
    defaultSort: { key: "code", dir: "asc" },
    search: { placeholder: "Search code or name", text: (r) => `${r.code} ${r.name}` },
    filters: [
      { key: "state", label: "Status", options: statusOptions("coupon"), value: (r) => r.state },
      { key: "type", label: "Type", options: [["percent", "Percentage"], ["fixed", "Fixed amount"]], value: (r) => r.type },
    ],
    rowHref: (r) => `#/coupons/${r.id}`,
    rowName: (r) => r.code,
    empty: { icon: "ticket-percent", title: "No coupons yet", action: button({ label: "Create coupon", href: "#/coupons/new", variant: "primary" }) },
    columns: [
      { key: "code", label: "Code", hideable: false, sort: (r) => r.code, csv: (r) => r.code, render: (r) => identity(r.code, r.name, { href: `#/coupons/${r.id}`, noAvatar: true }) },
      { key: "value", label: "Discount", sort: (r) => r.value, csv: (r) => couponValue(r), render: (r) => couponValue(r) },
      { key: "duration", label: "Applies to", sort: (r) => couponDuration(r), csv: (r) => couponDuration(r), render: (r) => couponDuration(r) },
      { key: "validity", label: "Valid", sort: (r) => r.validTo, csv: (r) => `${r.validFrom} to ${r.validTo}`, render: (r) => html`<span class="nowrap">${date(r.validFrom)} – ${date(r.validTo)}</span>` },
      { key: "used", label: "Redemptions", num: true, sort: (r) => r.used, csv: (r) => r.used, render: (r) => `${r.used}${r.maxRedemptions ? ` / ${r.maxRedemptions}` : ""}` },
      { key: "plans", label: "Plans", hidden: false, csv: (r) => planNames(r.plans), render: (r) => html`<span class="truncate max-200" title="${planNames(r.plans)}">${planNames(r.plans)}</span>` },
      { key: "state", label: "Status", sort: (r) => r.state, csv: (r) => r.state, render: (r) => statusBadge("coupon", r.state) },
    ],
    rowActions,
  });
  return {
    title: "Coupons & Discounts",
    crumbs: [["Coupons & Discounts"]],
    html: html`${pageHeader({ title: "Coupons & Discounts", description: "Codes a business can apply to its subscription.", actions: button({ label: "Create coupon", icon: "plus", variant: "primary", href: "#/coupons/new", permission: "coupons.manage" }) })}
      ${metricStrip([
        { label: "Redeemable now", value: number(rows.filter((r) => r.state === "active").length) },
        { label: "Subscriptions discounted", value: number(rows.reduce((t, r) => t + r.used, 0)) },
        { label: "Discount given", value: money(rows.reduce((t, r) => t + discountGiven(r.code), 0)), hint: "All invoices to date" },
        { label: "Scheduled", value: number(rows.filter((r) => r.state === "scheduled").length) },
      ])}
      ${table.html}`,
    mount: table.mount,
  };
}

export function couponDetailPage({ params }) {
  const c = coupon(params.id);
  if (!c) return { title: "Coupon not found", crumbs: [["Coupons & Discounts", "#/coupons"], ["Not found"]], html: notFoundState("Coupon", "#/coupons") };
  const uses = redemptionsOf(c.code);
  const state = couponStatus(c);
  return {
    title: c.code,
    crumbs: [["Coupons & Discounts", "#/coupons"], [c.code]],
    html: html`${pageHeader({ title: c.code, badges: statusBadge("coupon", state), description: c.name, actions: html`
        ${button({ label: "Edit", icon: "pencil", href: `#/coupons/${c.id}/edit`, permission: "coupons.manage" })}
        ${c.status === "disabled" ? button({ label: "Enable", icon: "circle-play", variant: "primary", action: "enable", permission: "coupons.manage" }) : button({ label: "Disable", icon: "ban", variant: "danger-soft", action: "disable", permission: "coupons.manage" })}` })}
      <div class="grid cols-side">
        ${panel({ title: "Usage history", flush: true, body: uses.length ? html`<div class="table-wrap" tabindex="0" role="region" aria-label="Usage history"><table class="table stack-table"><thead><tr><th scope="col">Business</th><th scope="col">Plan</th><th scope="col">Redeemed</th><th scope="col" class="col-num">Saved to date</th></tr></thead><tbody>${uses.map((s) => html`<tr><td class="cell-primary">${identity(business(s.businessId).name, s.id, { href: `#/subscriptions/${s.id}`, square: true })}</td><td data-label="Plan">${plan(s.planId).name}</td><td data-label="Redeemed" class="nowrap">${date(s.paidStartAt ?? s.createdAt)}</td><td data-label="Saved to date" class="col-num">${money(store.state.invoices.filter((i) => i.subscriptionId === s.id).reduce((t, i) => t + i.discount, 0), { cents: true })}</td></tr>`)}</tbody></table></div>` : emptyState({ icon: "ticket-percent", title: "Not used yet", text: "Redemptions appear here." }) })}
        ${panel({ title: "Terms", body: kv([["Discount", couponValue(c)], ["Applies to", couponDuration(c)], ["Valid from", date(c.validFrom)], ["Valid until", date(c.validTo)], ["Redemption limit", c.maxRedemptions ? `${uses.length} of ${c.maxRedemptions} used` : "Unlimited"], ["Plans", planNames(c.plans)], ["Created", date(c.createdAt)]]) })}
      </div>`,
    actions: { enable: () => setEnabled(c.id, true), disable: () => setEnabled(c.id, false) },
  };
}

export function couponEditorPage({ params }) {
  const existing = params.id ? coupon(params.id) : null;
  if (params.id && !existing) return { title: "Coupon not found", crumbs: [["Coupons & Discounts", "#/coupons"], ["Not found"]], html: notFoundState("Coupon", "#/coupons") };
  const c = existing ?? { code: "", name: "", type: "percent", value: "", duration: "once", months: 3, validFrom: nowIso().slice(0, 10), validTo: "", maxRedemptions: "", plans: [] };
  const used = existing ? redemptionsOf(existing.code).length : 0;
  const locked = used > 0 ? raw("disabled") : raw("");
  const title = existing ? `Edit ${existing.code}` : "Create coupon";

  return {
    title,
    crumbs: [["Coupons & Discounts", "#/coupons"], ...(existing ? [[existing.code, `#/coupons/${existing.id}`]] : []), [existing ? "Edit" : "Create"]],
    html: html`${pageHeader({ title, description: "A code is permanent once redeemed; so is its discount." })}
      ${used ? callout("info", "lock", html`<span class="small">${used} subscriptions use this coupon, so its code and discount are locked. Dates, limit and plans can still change.</span>`) : ""}
      <form class="form-page" novalidate>
        ${panel({ title: "Discount", body: html`<div class="stack">
          <div class="form-grid">
            ${input({ name: "code", label: "Code", required: true, value: c.code, hint: "Capital letters and digits, 4 to 20 characters.", attrs: `maxlength="20" pattern="[A-Z0-9]{4,20}" data-pattern-message="Use 4 to 20 capital letters or digits." autocapitalize="characters" ${used ? "disabled" : ""}` })}
            ${input({ name: "name", label: "Internal name", required: true, value: c.name, attrs: 'maxlength="60"' })}
          </div>
          <fieldset class="bare" ${locked}>${radioCards({ name: "type", legend: "Type", required: true, value: c.type, options: [["percent", "Percentage", "A share of the invoice"], ["fixed", "Fixed amount", "US dollars off"]] })}</fieldset>
          <div class="form-grid">
            ${input({ name: "value", label: "Value", type: "number", required: true, value: c.value, attrs: `min="1" step="1" ${used ? "disabled" : ""}`, hint: "Percent for percentage coupons, dollars for fixed ones." })}
            ${select({ name: "duration", label: "Applies to", required: true, value: c.duration, options: [["once", "First invoice only"], ["repeating", "A number of months"], ["forever", "Every invoice"]], attrs: used ? "disabled" : "" })}
            ${input({ name: "months", label: "Months", type: "number", required: true, value: c.months ?? 3, attrs: `min="1" max="36" step="1" ${used ? "disabled" : ""}`, className: "months-field" })}
          </div></div>` })}
        ${panel({ title: "Validity and limits", body: html`<div class="stack"><div class="form-grid">
          ${input({ name: "validFrom", label: "Valid from", type: "date", required: true, value: c.validFrom })}
          ${input({ name: "validTo", label: "Valid until", type: "date", required: true, value: c.validTo })}
          ${input({ name: "maxRedemptions", label: "Redemption limit", type: "number", value: c.maxRedemptions ?? "", attrs: 'min="1" step="1"', hint: "Leave empty for no limit." })}
        </div>
          ${multiPick({ name: "plans", legend: "Applicable plans", required: true, selected: c.plans, options: store.state.plans.filter((p) => p.status === "active").map((p) => [p.id, p.name]) })}</div>`,
          footer: html`${button({ label: "Cancel", href: existing ? `#/coupons/${existing.id}` : "#/coupons" })}<button type="submit" class="btn btn-primary">${existing ? "Save changes" : "Create coupon"}</button>` })}
      </form>`,
    mount: (root) => {
      const form = root.querySelector("form");
      const sync = () => {
        const repeating = form.elements.duration.value === "repeating";
        form.querySelector(".months-field").hidden = !repeating;
        form.elements.months.required = repeating;
      };
      form.addEventListener("change", sync);
      form.elements.code.addEventListener("input", (event) => {
        event.target.value = event.target.value.toUpperCase().replace(/\s/g, "");
      });
      sync();
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const values = validateForm(form, (v) => ({
          ...(store.state.coupons.some((x) => x.code === v.code && x.id !== existing?.id) ? { code: "This code already exists." } : {}),
          ...(v.type === "percent" && Number(v.value) > 100 ? { value: "A percentage cannot exceed 100." } : {}),
          ...(v.validFrom && v.validTo && v.validTo < v.validFrom ? { validTo: "Must be on or after the start date." } : {}),
          ...(v.maxRedemptions && Number(v.maxRedemptions) < used ? { maxRedemptions: `Already redeemed ${used} times.` } : {}),
        }));
        if (!values) return;
        const id = existing?.id ?? newId("cpn");
        const record = {
          code: values.code, name: values.name, type: values.type, value: Number(values.value), duration: values.duration,
          months: values.duration === "repeating" ? Number(values.months) : null, validFrom: values.validFrom, validTo: values.validTo,
          maxRedemptions: values.maxRedemptions ? Number(values.maxRedemptions) : null, plans: values.plans,
        };
        const saved = perform(() => store.update((state) => {
          if (existing) Object.assign(state.coupons.find((x) => x.id === id), record);
          else state.coupons.push({ id, status: "active", createdAt: nowIso(), ...record });
          store.audit({ action: existing ? "coupon.updated" : "coupon.created", resourceType: "coupon", resourceId: id, after: { code: record.code, value: record.value, type: record.type } });
        }), existing ? "Coupon saved" : "Coupon created");
        if (saved) location.hash = `#/coupons/${id}`;
      });
    },
  };
}

