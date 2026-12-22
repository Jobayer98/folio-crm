import { type FormField, type FormQuestion, builtInQuestionType, formBuiltIns, formDefinition, isFormBuiltIn } from "@folio/contracts/capture-forms";
import type { CustomField } from "../customization/public";
import type { CaptureFormDetail } from "./api";
import { targetLabel } from "./labels";

/** A form being edited: what a version holds, with the list of sites as typed text. */
export interface FormDraft {
  title: string;
  fields: FormField[];
  consentOn: boolean;
  consentText: string;
  consentRequired: boolean;
  successMessage: string;
  redirectUrl: string;
  /** One site address per line. */
  sites: string;
}

export const draftOf = (form: CaptureFormDetail): FormDraft => ({
  title: form.title,
  fields: form.fields.map((field) => ({ ...field, help: field.help ?? null, value: field.value ?? null })),
  consentOn: form.consent !== null,
  consentText: form.consent?.text ?? "",
  consentRequired: form.consent?.required ?? true,
  successMessage: form.successMessage,
  redirectUrl: form.redirectUrl ?? "",
  sites: form.allowedOrigins.join("\n"),
});

const lines = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

/** The version to save, or a message per part of the form, keyed as the server names them. */
export function definitionOf(draft: FormDraft) {
  const sites = lines(draft.sites);
  const parsed = formDefinition.safeParse({
    title: draft.title,
    fields: draft.fields.map((field) => ({ ...field, help: field.help?.trim() ? field.help : null })),
    consent: draft.consentOn ? { text: draft.consentText, required: draft.consentRequired } : null,
    successMessage: draft.successMessage,
    redirectUrl: draft.redirectUrl.trim() || null,
    allowedOrigins: sites,
  });
  if (parsed.success) return { ok: true as const, definition: parsed.data };
  const errors: Record<string, string> = {};
  for (const issue of parsed.error.issues) errors[issue.path.join(".")] ??= issue.message;
  return { ok: false as const, errors };
}

/** The first message about the sites, with the line it is about. */
export function sitesError(errors: Readonly<Record<string, string>>, draft: FormDraft) {
  if (errors.allowedOrigins) return errors.allowedOrigins;
  const found = Object.entries(errors).find(([path]) => path.startsWith("allowedOrigins."));
  if (!found) return undefined;
  const line = lines(draft.sites)[Number(found[0].split(".")[1])];
  return line ? `${line}: ${found[1]}` : found[1];
}

/** What a field fills in Folio: "Last name", "Packaging type (your field)". */
export function folioFieldName(key: string, custom: readonly CustomField[]) {
  if (isFormBuiltIn(key)) return targetLabel(key);
  const found = custom.find((field) => `custom.${field.key}` === key);
  return found ? `${found.label} (your field)` : "A field that no longer exists";
}

/** The fields a form may still add: the lead's own first, then the workspace's. */
export function addable(draft: FormDraft, custom: readonly CustomField[]): FormField[] {
  const used = new Set(draft.fields.map((field) => field.key));
  const field = (key: string, label: string, help: string | null): FormField => ({ key, label, help, required: key === "lastName", hidden: false, value: null });
  return [
    ...formBuiltIns.map((key) => field(key, targetLabel(key), null)),
    // A form's label and help are shorter than a field's own may be.
    ...custom.filter((entry) => !entry.archived).map((entry) => field(`custom.${entry.key}`, entry.label.slice(0, 100), entry.helpText?.slice(0, 200) ?? null)),
  ].filter((entry) => !used.has(entry.key));
}

const isContact = (key: string) => key === "email" || key === "phone";

/** The fields after a removal: the last way to reach the person becomes required. */
export function withoutField(fields: readonly FormField[], key: string): FormField[] {
  const rest = fields.filter((field) => field.key !== key);
  const contacts = rest.filter((field) => isContact(field.key));
  return isContact(key) && contacts.length === 1 ? rest.map((field) => (isContact(field.key) ? { ...field, required: true } : field)) : rest;
}

/** Why a field's Required switch is locked on, or null when it is free. */
export function lockedRequired(field: FormField, fields: readonly FormField[]): string | null {
  if (field.key === "lastName") return "Every lead needs it";
  if (isContact(field.key) && fields.filter((entry) => isContact(entry.key)).length === 1) return "The only way to reach the person";
  return null;
}

/** Whether visitors need to give an email or a phone, either one. */
export const eitherContact = (field: FormField, fields: readonly FormField[]) =>
  isContact(field.key) && fields.filter((entry) => isContact(entry.key) && !entry.required).length === 2;

/** The questions as the hosted page will ask them, for the preview. */
export function questionsOf(fields: readonly FormField[], custom: readonly CustomField[]): FormQuestion[] {
  return fields.flatMap((field): FormQuestion[] => {
    if (field.hidden) return [];
    const common = { key: field.key, label: field.label.trim() || folioFieldName(field.key, custom), help: field.help?.trim() || null, required: field.required };
    if (isFormBuiltIn(field.key)) return [{ ...common, type: builtInQuestionType[field.key], options: null, numberScale: null }];
    const found = custom.find((entry) => `custom.${entry.key}` === field.key && !entry.archived);
    if (!found) return [];
    const options = found.options?.filter((option) => !option.archived).map((option) => ({ key: option.key, label: option.label })) ?? null;
    return [{ ...common, type: found.type, options, numberScale: found.numberScale }];
  });
}
