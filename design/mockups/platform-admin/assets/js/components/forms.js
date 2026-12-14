/** Form fields and validation. Required fields carry a red asterisk and are checked on submit. */
import { html, raw, setHtml } from "../utils/html.js";
import { icon } from "./ui.js";

let sequence = 0;
const nextId = (name) => `f-${name.replace(/[^a-z0-9]/gi, "-")}-${(sequence += 1)}`;
const star = (required) => (required ? html`<span class="req" aria-hidden="true">*</span>` : "");
const wrap = (id, label, required, control, hint, className = "") =>
  html`<div class="field ${className}"><label for="${id}">${label}${star(required)}</label>${control}${hint ? html`<span class="hint">${hint}</span>` : ""}</div>`;

export function input({ name, label, type = "text", value = "", required = false, hint, placeholder = "", attrs = "", className, prefix, suffix }) {
  const id = nextId(name);
  const control = html`<input class="input" id="${id}" name="${name}" type="${type}" value="${value}" placeholder="${placeholder}" ${required ? raw("required") : ""} ${raw(attrs)}>`;
  return wrap(id, label, required, prefix || suffix ? html`<div class="input-group">${prefix ? html`<span class="addon">${prefix}</span>` : ""}${control}${suffix ? html`<span class="addon">${suffix}</span>` : ""}</div>` : control, hint, className);
}

export function textarea({ name, label, value = "", required = false, hint, placeholder = "", rows = 4, attrs = "", className }) {
  const id = nextId(name);
  return wrap(id, label, required, html`<textarea class="textarea" id="${id}" name="${name}" rows="${rows}" placeholder="${placeholder}" ${required ? raw("required") : ""} ${raw(attrs)}>${value}</textarea>`, hint, className);
}

export function select({ name, label, options, value = "", required = false, hint, placeholder, attrs = "", className }) {
  const id = nextId(name);
  return wrap(id, label, required, html`<select class="select" id="${id}" name="${name}" ${required ? raw("required") : ""} ${raw(attrs)}>${placeholder ? html`<option value="">${placeholder}</option>` : ""}${options.map(([v, l]) => html`<option value="${v}" ${String(v) === String(value) ? raw("selected") : ""}>${l}</option>`)}</select>`, hint, className);
}

export const checkbox = ({ name, label, checked = false, sub, value = "on", attrs = "" }) =>
  html`<label class="check"><input type="checkbox" name="${name}" value="${value}" ${checked ? raw("checked") : ""} ${raw(attrs)}><span>${label}${sub ? html`<span class="sub">${sub}</span>` : ""}</span></label>`;

export const switchControl = ({ name, checked = false, label, attrs = "" }) =>
  html`<span class="switch"><input type="checkbox" role="switch" name="${name}" aria-label="${label}" ${checked ? raw("checked") : ""} ${raw(attrs)}><span></span></span>`;

/** Several of many, as a scrollable checklist. */
export function multiPick({ name, legend, options, selected = [], required = false, hint }) {
  return html`<fieldset class="field" data-multi="${name}" ${required ? raw("data-required-group") : ""}><legend>${legend}${star(required)}</legend>
    <div class="picker">${options.map(([v, l, sub]) => checkbox({ name, value: v, label: l, sub, checked: selected.includes(v) }))}</div>${hint ? html`<span class="hint">${hint}</span>` : ""}</fieldset>`;
}

export const radioCards = ({ name, legend, options, value, required = false }) =>
  html`<fieldset class="field"><legend>${legend}${star(required)}</legend><div class="radio-cards">${options.map(([v, l, sub]) => html`<label class="radio-card"><input type="radio" name="${name}" value="${v}" ${v === value ? raw("checked") : ""} ${required ? raw("required") : ""}><span><span class="medium">${l}</span>${sub ? html`<span class="sub">${sub}</span>` : ""}</span></label>`)}</div></fieldset>`;

export function readValues(form) {
  const values = {};
  for (const group of form.querySelectorAll("[data-multi]")) values[group.dataset.multi] = [];
  for (const element of form.elements) {
    const { name, type } = element;
    if (!name) continue;
    if (element.closest("[data-multi]")) {
      if (element.checked) values[name].push(element.value);
    } else if (type === "checkbox") values[name] = element.checked;
    else if (type === "radio") {
      if (element.checked) values[name] = element.value;
    } else values[name] = element.value.trim();
  }
  return values;
}

function messageFor(element) {
  const value = element.value.trim();
  if (element.disabled || element.type === "hidden") return null;
  if (element.type === "radio") return element.required && !element.form.querySelector(`[name="${element.name}"]:checked`) ? "Choose an option." : null;
  if (element.type === "checkbox") return element.required && !element.checked ? "Tick this to continue." : null;
  if (element.required && !value) return element.tagName === "SELECT" ? "Choose an option." : "This field is required.";
  if (!value) return null;
  if (element.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) return "Enter an email address like name@company.com.";
  if (element.type === "url" && !/^https:\/\/[^\s]+\.[^\s]+$/.test(value)) return "Enter a full address that starts with https://.";
  if (element.minLength > 0 && value.length < element.minLength) return `Use at least ${element.minLength} characters.`;
  if (element.type === "number") {
    const n = Number(value);
    if (Number.isNaN(n)) return "Enter a number.";
    if (element.min !== "" && n < Number(element.min)) return `Enter ${element.min} or more.`;
    if (element.max !== "" && n > Number(element.max)) return `Enter ${element.max} or less.`;
    if (element.step === "1" && !Number.isInteger(n)) return "Enter a whole number.";
  }
  if (element.pattern && !new RegExp(`^(?:${element.pattern})$`).test(value)) return element.dataset.patternMessage ?? "Check the format.";
  if (element.dataset.mustEqual !== undefined && value !== element.dataset.mustEqual) return "This does not match.";
  return null;
}

function clearErrors(form) {
  for (const node of form.querySelectorAll(".error-text")) node.remove();
  for (const element of form.querySelectorAll("[aria-invalid]")) {
    element.removeAttribute("aria-invalid");
    element.removeAttribute("aria-describedby");
  }
}

function showError(target, message) {
  const field = target.closest(".field") ?? target.parentElement;
  if (field.querySelector(".error-text")) return;
  const id = `err-${(sequence += 1)}`;
  const node = document.createElement("span");
  node.className = "error-text";
  node.id = id;
  setHtml(node, html`${icon("circle-alert")}${message}`);
  field.append(node);
  const control = target.matches("input, select, textarea") ? target : target.querySelector("input, select, textarea");
  control?.setAttribute("aria-invalid", "true");
  control?.setAttribute("aria-describedby", id);
}

/**
 * Validates a form, shows messages beside the fields and focuses the first problem.
 * `rules(values)` returns extra {fieldName: message} errors. Returns the values, or null.
 */
export function validateForm(form, rules) {
  clearErrors(form);
  const problems = [];
  for (const element of form.elements) {
    if (element.tagName === "BUTTON" || element.tagName === "FIELDSET" || element.closest("[data-multi]")) continue;
    const message = messageFor(element);
    if (message) problems.push([element, message]);
  }
  for (const group of form.querySelectorAll("[data-required-group]")) {
    if (!group.querySelector("input:checked")) problems.push([group, "Choose at least one."]);
  }
  const values = readValues(form);
  for (const [name, message] of Object.entries(rules?.(values) ?? {})) {
    const target = form.querySelector(`[data-multi="${name}"]`) ?? form.elements.namedItem(name);
    if (target && message) problems.push([target.length && !target.tagName ? target[0] : target, message]);
  }
  for (const [target, message] of problems) showError(target, message);
  if (problems.length) {
    const first = form.querySelector('[aria-invalid="true"]');
    first?.focus();
    return null;
  }
  return values;
}

/** Clears a field's message as soon as the person changes it. */
document.addEventListener("input", (event) => {
  const control = event.target.closest?.('[aria-invalid="true"]');
  if (!control) return;
  control.removeAttribute("aria-invalid");
  control.removeAttribute("aria-describedby");
  (control.closest(".field") ?? control.parentElement).querySelector(".error-text")?.remove();
});
