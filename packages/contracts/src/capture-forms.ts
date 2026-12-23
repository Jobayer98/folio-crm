import { z } from "zod";
import { type AttributionKey, type MappingRule, newCaptureSource, oneOwnerRule } from "./acquisition.js";
import { type CustomFieldRule, type CustomValue, parseCustomValue } from "./custom-values.js";
import type { CustomFieldType } from "./customization.js";
import { normalizePhone } from "./customers.js";

// BR-ACQ-013 to BR-ACQ-018: one set of rules for the builder, the hosted page and the server.

/** The lead's own fields a form may ask for. The source and the owner are settings of the form, never questions. */
export const formBuiltIns = ["firstName", "lastName", "companyName", "email", "phone"] as const;
export type FormBuiltIn = (typeof formBuiltIns)[number];
export const isFormBuiltIn = (key: string): key is FormBuiltIn => (formBuiltIns as readonly string[]).includes(key);

export const formLimits = {
  fields: 30,
  fieldsBytes: 32 * 1024,
  title: 100,
  label: 100,
  help: 200,
  consent: 1000,
  successMessage: 500,
  redirectUrl: 2000,
  origins: 10,
} as const;

/** Campaign values a form takes from its page's address, by query parameter. */
export const formUtmKeys = {
  utm_source: "utmSource",
  utm_medium: "utmMedium",
  utm_campaign: "utmCampaign",
  utm_term: "utmTerm",
  utm_content: "utmContent",
} as const satisfies Record<string, AttributionKey>;

/** Text of 1 to `max` characters; `lines` allows line breaks. */
const text = (max: number, empty: string, lines = false) =>
  z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n").trim())
    .refine((value) => value !== "", empty)
    .refine((value) => Array.from(value).length <= max && !/[\p{Cc}\p{Cs}]/u.test(lines ? value.replace(/\n/g, "") : value), `Use up to ${max.toLocaleString("en")} characters.`);

const formField = z.strictObject({
  key: z.string().regex(/^(firstName|lastName|companyName|email|phone|custom\.[a-z][a-z0-9_]{0,39})$/, "This field cannot be on a form."),
  label: text(formLimits.label, "Enter a label."),
  help: text(formLimits.help, "Enter help text or leave it out.").nullable().default(null),
  required: z.boolean(),
  /** A field the visitor never sees; it always sends `value`, an option of a custom pick list. */
  hidden: z.boolean().default(false),
  value: z.string().min(1).max(40).nullable().default(null),
});
export type FormField = z.infer<typeof formField>;

/** An https address without anything after the host, as the browser compares origins; undefined when it is not one. */
export function httpsOrigin(value: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  const plain = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  // A wildcard would let every site of a shared host frame the form.
  return url.protocol === "https:" && plain && !url.hostname.includes("*") ? url.origin : undefined;
}

const origin = z.string().max(300, "Use a site address such as https://www.example.com.").transform((value, ctx) => {
  const found = httpsOrigin(value);
  if (found) return found;
  ctx.addIssue({ code: "custom", message: "Use a site address such as https://www.example.com." });
  return z.NEVER;
});

/** What one version of a form holds (BR-ACQ-014 to BR-ACQ-016, BR-ACQ-018), and where it may be shown. */
export const formDefinition = z
  .strictObject({
    title: text(formLimits.title, "Enter a title."),
    fields: z.array(formField).min(1, "Add at least one field.").max(formLimits.fields, `Use up to ${formLimits.fields} fields.`),
    consent: z.strictObject({ text: text(formLimits.consent, "Enter the consent text.", true), required: z.boolean() }).nullable(),
    successMessage: text(formLimits.successMessage, "Enter a message.", true),
    redirectUrl: z.string().trim().max(formLimits.redirectUrl, "Use a shorter address.").nullable().default(null),
    allowedOrigins: z.array(origin).max(formLimits.origins, `Use up to ${formLimits.origins} sites.`),
  })
  .superRefine((form, ctx) => {
    const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
    const place = new Map<string, number>();
    form.fields.forEach((field, index) => {
      if (place.has(field.key)) issue(["fields", index, "key"], "Each field is on a form once.");
      else place.set(field.key, index);
      if (field.hidden) {
        if (!field.key.startsWith("custom.")) issue(["fields", index, "hidden"], "Only a custom pick list can be hidden.");
        else if (field.value === null) issue(["fields", index, "value"], "Choose the value this field always sends.");
      } else if (field.value !== null) issue(["fields", index, "value"], "Only a hidden field has a fixed value.");
    });
    const lastName = form.fields.find((field) => field.key === "lastName");
    if (!lastName) issue(["fields"], "Add the last name: every lead needs one.");
    else if (!lastName.required) issue(["fields", place.get("lastName") ?? 0, "required"], "The last name is always required.");
    const methods = form.fields.filter((field) => field.key === "email" || field.key === "phone");
    const only = methods[0];
    if (!only) issue(["fields"], "Add an email or phone: every lead needs one.");
    else if (methods.length === 1 && !only.required) issue(["fields", place.get(only.key) ?? 0, "required"], "Required, because the form has no other way to reach the person.");
    if (new TextEncoder().encode(JSON.stringify(form.fields)).length > formLimits.fieldsBytes) issue(["fields"], "The fields are larger than 32 KiB. Shorten some texts.");
    if (new Set(form.allowedOrigins).size !== form.allowedOrigins.length) issue(["allowedOrigins"], "List each site once.");
    if (form.redirectUrl !== null) {
      const target = URL.canParse(form.redirectUrl) ? new URL(form.redirectUrl) : undefined;
      if (target?.protocol !== "https:" || target.username || target.password) issue(["redirectUrl"], "Use an address that starts with https://.");
      else if (!form.allowedOrigins.includes(target.origin)) issue(["redirectUrl"], "Use an address on one of the allowed sites.");
    }
  });
export type FormDefinition = z.infer<typeof formDefinition>;

/** Where a new form starts: complete, so it can be activated as it is. */
export const starterForm = (title: string): FormDefinition => ({
  title,
  fields: [
    { key: "firstName", label: "First name", help: null, required: false, hidden: false, value: null },
    { key: "lastName", label: "Last name", help: null, required: true, hidden: false, value: null },
    { key: "email", label: "Email", help: null, required: false, hidden: false, value: null },
    { key: "phone", label: "Phone", help: null, required: false, hidden: false, value: null },
    { key: "companyName", label: "Company", help: null, required: false, hidden: false, value: null },
  ],
  consent: null,
  successMessage: "Thank you. We have your request.",
  redirectUrl: null,
  allowedOrigins: [],
});

/**
 * The mapping a form version stands for (BR-ACQ-013): one rule per field of the lead's own and per campaign key. Custom
 * fields have no mapping target; their values are read by the field's key.
 */
export function formMapping(fields: readonly FormField[]): MappingRule[] {
  return [
    ...fields
      .filter((field) => isFormBuiltIn(field.key))
      .map((field): MappingRule => {
        const key = field.key as FormBuiltIn;
        return { from: `values.${key}`, to: key, transforms: key === "phone" ? [{ op: "phone" }] : key === "email" ? [{ op: "trim" }, { op: "lowercase" }] : [{ op: "trim" }] };
      }),
    ...Object.values(formUtmKeys).map((key): MappingRule => ({ from: `utm.${key}`, to: `attribution.${key}` })),
  ];
}

/** `createCaptureForm`. */
export const createCaptureFormInput = newCaptureSource.omit({ connectionId: true }).refine(oneOwnerRule.check, oneOwnerRule.problem);
export type CreateCaptureFormInput = z.infer<typeof createCaptureFormInput>;

const version = z.number().int().min(1).max(2147483647);
/** The request around a form: the definition itself is checked apart, so that a failure names the field as FORM_INVALID. */
export const saveCaptureFormEnvelope = z.looseObject({ expectedVersion: version });

export const listCaptureFormsQuery = z.strictObject({
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListCaptureFormsQuery = z.infer<typeof listCaptureFormsQuery>;

/** A question as the hosted page asks it. */
export interface FormQuestion {
  key: string;
  label: string;
  help: string | null;
  required: boolean;
  type: CustomFieldType;
  options: { key: string; label: string }[] | null;
  numberScale: number | null;
}
export const builtInQuestionType: Record<FormBuiltIn, CustomFieldType> = { firstName: "TEXT", lastName: "TEXT", companyName: "TEXT", email: "EMAIL", phone: "PHONE" };

/** The longest text a visitor can type for a type; the page caps its inputs at these, so only a script goes past. */
const maxLengths: Record<CustomFieldType, number> = { TEXT: 255, LONG_TEXT: 10000, NUMBER: 64, MONEY: 64, DATE: 32, BOOLEAN: 5, SELECT: 40, MULTI_SELECT: 40, URL: 2048, EMAIL: 254, PHONE: 32 };
export const questionMaxLength = (question: Pick<FormQuestion, "key" | "type">) => (isFormBuiltIn(question.key) && question.type === "TEXT" ? 200 : maxLengths[question.type]);

/** Whether a value could not have been typed into the page (BR-ACQ-017). */
export function beyondInput(question: FormQuestion, value: unknown): boolean {
  const max = questionMaxLength(question);
  const tooLong = (part: unknown) => typeof part === "string" && Array.from(part).length > max;
  return Array.isArray(value) ? value.length > 50 || value.some(tooLong) : tooLong(value);
}

/** The key of the "email or phone" group in an answer's errors. */
export const contactGroup = "emailOrPhone";

/**
 * Checks a visitor's answers and returns them normalized, or a message per question. Empty answers are left out.
 * `region` reads a phone number typed without a country code.
 */
export function checkAnswers(questions: readonly FormQuestion[], answers: Readonly<Record<string, unknown>>, region: string | null) {
  const errors: Record<string, string> = {};
  const values: Record<string, CustomValue> = {};
  for (const question of questions) {
    const raw = answers[question.key];
    if (raw !== undefined && raw !== null && !(typeof raw === "string" && raw.trim() === "")) {
      const rule: CustomFieldRule = {
        ...question,
        archived: false,
        options: question.options?.map((option) => ({ key: option.key, archived: false })) ?? null,
      };
      if (question.key === "phone" && typeof raw === "string") {
        const phone = normalizePhone(raw, region);
        if (!phone.ok) errors[question.key] = phone.message;
        else if (phone.e164) values[question.key] = phone.e164;
      } else {
        const parsed = parseCustomValue(rule, raw, region);
        if (!parsed.ok) errors[question.key] = parsed.message;
        else if (parsed.value !== null) values[question.key] = parsed.value;
      }
      if (isFormBuiltIn(question.key) && beyondInput(question, raw)) errors[question.key] = `Use up to ${questionMaxLength(question)} characters.`;
    }
    if (question.required && values[question.key] === undefined && !errors[question.key]) {
      errors[question.key] = question.options || question.type === "BOOLEAN" ? "Choose an answer." : "This field is required.";
    }
  }
  const methods = questions.filter((question) => question.key === "email" || question.key === "phone");
  if (methods.length === 2 && methods.every((question) => values[question.key] === undefined && !errors[question.key])) {
    errors[contactGroup] = "Enter an email address or a phone number.";
  }
  return { errors, values };
}

/** Text a single visitor-supplied campaign value may hold; longer ones are cut when recorded. */
const utmValue = z.string().max(2000);

/** `submitPublicForm`: what the hosted page sends. `website` is the trap no visitor sees. */
export const submitFormInput = z.strictObject({
  token: z.string().max(400),
  answers: z.record(z.string().max(60), z.union([z.string(), z.boolean(), z.array(z.string()).max(200)])).refine((value) => Object.keys(value).length <= formLimits.fields, "Too many answers."),
  consent: z.boolean().default(false),
  utm: z.strictObject({ utmSource: utmValue.optional(), utmMedium: utmValue.optional(), utmCampaign: utmValue.optional(), utmTerm: utmValue.optional(), utmContent: utmValue.optional() }).default({}),
  website: z.string().max(2000).default(""),
});
export type SubmitFormInput = z.infer<typeof submitFormInput>;
