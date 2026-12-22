import { contactFieldRules, earliestDate, isWebsite, normalizePhone, tooEarlyMessage } from "./customers.js";
import type { CustomFieldType } from "./customization.js";
import { amountMessage, amountPattern, isCalendarDate } from "./sales.js";

// BR-CFG-004 to BR-CFG-007: one validator for custom values, used by every form and by the server, so both say the same.

/** What the validator needs to know of a field. */
export interface CustomFieldRule {
  key: string;
  label: string;
  type: CustomFieldType;
  numberScale: number | null;
  required: boolean;
  archived: boolean;
  options: readonly { key: string; archived: boolean }[] | null;
}
/** A stored value: text, decimal and date strings, a boolean, or a list of option keys. */
export type CustomValue = string | boolean | string[];
export type CustomValues = Record<string, CustomValue>;
/** At most 64 KiB of custom values on one record (BR-CFG-007). */
export const customValuesLimit = 65536;
export const multiSelectLimit = 20;
export const customFieldPath = (key: string) => `customFields.${key}`;

const CONTROL = /[\p{Cc}\p{Cs}]/u;
const codePoints = (value: string) => Array.from(value).length;
type Parsed = { ok: true; value: CustomValue | null } | { ok: false; message: string };
const fail = (message: string): Parsed => ({ ok: false, message });
const ok = (value: CustomValue | null): Parsed => ({ ok: true, value });

/** A decimal string or a finite number, as a plain decimal string within ±10^15 and `scale` decimals. */
function decimal(raw: unknown, scale: number): Parsed {
  const text = typeof raw === "number" && Number.isFinite(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : null;
  const message =
    scale === 0
      ? "Enter a whole number below 1,000,000,000,000,000, such as 42."
      : `Enter a number below 1,000,000,000,000,000 with at most ${scale} ${scale === 1 ? "decimal" : "decimals"}, such as 42.5.`;
  if (text === null) return fail(message);
  if (text === "") return ok(null);
  const pattern = new RegExp(`^-?(0|[1-9][0-9]{0,14})${scale > 0 ? `(\\.[0-9]{1,${scale}})?` : ""}$`);
  return pattern.test(text) ? ok(text === "-0" ? "0" : text) : fail(message);
}

/**
 * One value for one field, normalized: empty text and empty lists become `null` (no value). `current` is the
 * record's own value, so an option archived since it was chosen stays acceptable (BR-CFG-002).
 */
export function parseCustomValue(field: CustomFieldRule, raw: unknown, region: string | null, current?: CustomValue): Parsed {
  if (raw === null) return ok(null);
  const activeOption = (key: unknown) =>
    typeof key === "string" &&
    (field.options ?? []).some((option) => option.key === key && (!option.archived || key === current || (Array.isArray(current) && current.includes(key))));
  switch (field.type) {
    case "TEXT": {
      if (typeof raw !== "string") return fail("Enter text.");
      const value = raw.trim();
      if (codePoints(value) > 255 || CONTROL.test(value)) return fail("Use up to 255 characters without control characters.");
      return ok(value === "" ? null : value);
    }
    case "LONG_TEXT": {
      if (typeof raw !== "string") return fail("Enter text.");
      const value = raw.replace(/\r\n?/g, "\n").trim();
      const control = Array.from(value).some((char) => {
        const code = char.codePointAt(0) ?? 0;
        return (code < 0x20 && code !== 0x0a && code !== 0x09) || (code >= 0x7f && code <= 0x9f) || /\p{Cs}/u.test(char);
      });
      if (codePoints(value) > 10000 || control) return fail("Use up to 10,000 characters.");
      return ok(value === "" ? null : value);
    }
    case "NUMBER":
      return decimal(raw, field.numberScale ?? 0);
    case "MONEY": {
      const text = typeof raw === "number" && Number.isFinite(raw) ? String(raw) : typeof raw === "string" ? raw.trim() : null;
      if (text === "") return ok(null);
      return text !== null && amountPattern.test(text) ? ok(text) : fail(amountMessage);
    }
    case "DATE": {
      if (typeof raw !== "string") return fail("Enter a date such as 2027-03-31.");
      const value = raw.trim();
      if (value === "") return ok(null);
      if (!isCalendarDate(value)) return fail("Enter a date such as 2027-03-31.");
      return value < earliestDate ? fail(tooEarlyMessage) : ok(value);
    }
    case "BOOLEAN":
      return typeof raw === "boolean" ? ok(raw) : fail("Choose yes or no.");
    case "SELECT":
      if (raw === "") return ok(null);
      return activeOption(raw) ? ok(raw as string) : fail("Choose an option from the list.");
    case "MULTI_SELECT": {
      if (!Array.isArray(raw)) return fail("Choose options from the list.");
      if (raw.length > multiSelectLimit) return fail(`Choose at most ${multiSelectLimit} options.`);
      if (new Set(raw).size !== raw.length) return fail("Choose each option once.");
      if (!raw.every(activeOption)) return fail("Choose options from the list.");
      return ok(raw.length === 0 ? null : (raw as string[]));
    }
    case "URL": {
      if (typeof raw !== "string") return fail("Enter a web address starting with http:// or https://.");
      const value = raw.trim();
      if (value === "") return ok(null);
      return isWebsite(value) ? ok(value) : fail("Enter a web address starting with http:// or https://.");
    }
    case "EMAIL": {
      if (typeof raw !== "string") return fail("Enter a valid email address.");
      const parsed = contactFieldRules.email.safeParse(raw);
      return parsed.success ? ok(parsed.data) : fail(parsed.error.issues[0]?.message ?? "Enter a valid email address.");
    }
    case "PHONE": {
      if (typeof raw !== "string" || raw.length > 32) return fail("Enter a phone number of up to 32 characters.");
      const parsed = normalizePhone(raw, region);
      return parsed.ok ? ok(parsed.e164) : fail(parsed.message);
    }
  }
}

const same = (a: CustomValue | undefined, b: CustomValue | undefined) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export type CustomValuesResult =
  | { ok: true; values: CustomValues; changed: string[] }
  | { ok: false; code: "CUSTOM_FIELD_UNKNOWN" | "CUSTOM_FIELD_ARCHIVED" | "INVALID_INPUT"; errors: Record<string, string> };

/**
 * Applies `input` (keyed by field key; `null` clears) to the record's `current` values (BR-CFG-005 to BR-CFG-007).
 * On create every active required field needs a value when `enforceRequired`; on update a required field may not be
 * cleared, but a record stored before the field became required stays valid. Returns the record's new values and the
 * keys that changed, or the errors keyed `customFields.<key>`.
 */
export function applyCustomValues(
  fields: readonly CustomFieldRule[],
  input: Record<string, unknown> | undefined,
  options: { mode: "create" | "update"; current?: CustomValues; region: string | null; enforceRequired: boolean },
): CustomValuesResult {
  const current = options.current ?? {};
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const errors: Record<string, string> = {};
  let code: "CUSTOM_FIELD_UNKNOWN" | "CUSTOM_FIELD_ARCHIVED" | "INVALID_INPUT" = "INVALID_INPUT";
  const values: CustomValues = { ...current };
  for (const [key, raw] of Object.entries(input ?? {})) {
    const field = byKey.get(key);
    if (!field) {
      errors[customFieldPath(key)] = "This record type has no field with this key.";
      code = "CUSTOM_FIELD_UNKNOWN";
      continue;
    }
    if (field.archived) {
      errors[customFieldPath(key)] = "This field is archived; its value is read-only.";
      if (code !== "CUSTOM_FIELD_UNKNOWN") code = "CUSTOM_FIELD_ARCHIVED";
      continue;
    }
    const parsed = parseCustomValue(field, raw, options.region, current[key]);
    if (!parsed.ok) {
      errors[customFieldPath(key)] = parsed.message;
      continue;
    }
    if (parsed.value === null) delete values[key];
    else values[key] = parsed.value;
  }
  for (const field of fields) {
    if (!field.required || field.archived || errors[customFieldPath(field.key)]) continue;
    const missing = values[field.key] === undefined;
    const cleared = options.mode === "update" && missing && input !== undefined && field.key in input;
    if ((options.mode === "create" && options.enforceRequired && missing) || cleared) {
      errors[customFieldPath(field.key)] = `Enter ${field.label}.`;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, code, errors };
  if (new TextEncoder().encode(JSON.stringify(values)).length > customValuesLimit) {
    return { ok: false, code: "INVALID_INPUT", errors: { customFields: "These values are too long together. Shorten some of them." } };
  }
  const changed = [...new Set([...Object.keys(current), ...Object.keys(values)])].filter((key) => !same(current[key], values[key])).sort();
  return { ok: true, values, changed };
}
