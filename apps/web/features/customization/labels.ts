import { ApiFailure, failureMessage } from "../tenancy/public";
import type { CustomField, CustomFieldEntity, CustomFieldType, OptionSetPurpose } from "./api";

/** How each pick list is named on the Customization page. */
export const setCopy: Record<OptionSetPurpose, { title: string; singular: string; description: string }> = {
  LEAD_SOURCE: {
    title: "Lead sources",
    singular: "source",
    description: "Where a lead came from. Keys never change, so reports and imports stay correct when you rename.",
  },
  LIFECYCLE_STAGE: {
    title: "Lifecycle stages",
    singular: "stage",
    description: "Tells prospects from customers on contacts and companies. Nothing changes a stage automatically.",
  },
  TICKET_CATEGORY: {
    title: "Ticket categories",
    singular: "category",
    description: "What a support ticket is about. Keys never change, so tickets stay correct when you rename.",
  },
};

const messages: Record<string, string> = {
  OPTION_LIMIT: "A list holds at most 100 options, archived ones included.",
  LAST_ACTIVE_OPTION: "A list keeps at least one active option. Add or restore another first.",
  VERSION_CONFLICT: "Someone changed this list while you were editing. The latest options are shown.",
  ALREADY_ARCHIVED: "This option was already archived. The latest options are shown.",
  NOT_ARCHIVED: "This option is not archived any more. The latest options are shown.",
};

/** A Customization failure in words: the rule the server named, otherwise the shared message. */
export function customizationFailure(error: unknown): { message: string; requestId?: string | undefined } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    if (error.code === "OPTION_IN_USE_AS_DEFAULT") {
      const uses = Number(error.details.uses ?? 0);
      const message =
        uses === 1
          ? "This option is the default of 1 setting, such as a lead capture source. Change it first."
          : `This option is the default of ${uses} settings, such as lead capture sources. Change them first.`;
      return { message, requestId: error.requestId };
    }
    return { message: messages[error.code] ?? error.message, requestId: error.requestId };
  }
  return { message: failureMessage(error) };
}

export const entityTabs: { value: CustomFieldEntity; label: string; plural: string }[] = [
  { value: "LEAD", label: "Leads", plural: "leads" },
  { value: "CONTACT", label: "Contacts", plural: "contacts" },
  { value: "COMPANY", label: "Companies", plural: "companies" },
  { value: "DEAL", label: "Deals", plural: "deals" },
];

/** Each field type in words, with the one-line explanation the type choice shows. */
export const typeCopy: Record<CustomFieldType, { label: string; description: string }> = {
  TEXT: { label: "Text", description: "One line, up to 255 characters." },
  LONG_TEXT: { label: "Long text", description: "Several paragraphs, up to 10,000 characters." },
  NUMBER: { label: "Number", description: "A number with up to 6 decimals." },
  MONEY: { label: "Money", description: "An amount in the workspace currency." },
  DATE: { label: "Date", description: "A calendar date." },
  BOOLEAN: { label: "Yes or no", description: "A checkbox." },
  SELECT: { label: "Pick list", description: "One choice from your options." },
  MULTI_SELECT: { label: "Multi-select", description: "Up to 20 choices from your options." },
  URL: { label: "Web address", description: "A link starting with http:// or https://." },
  EMAIL: { label: "Email", description: "An email address." },
  PHONE: { label: "Phone", description: "A phone number, checked like other phone fields." },
};

/** "Number (2 decimals)", "Pick list (6 options)": the type with the detail that matters in a list. */
export function typeSummary(field: Pick<CustomField, "type" | "numberScale" | "options">) {
  const label = typeCopy[field.type].label;
  if (field.type === "NUMBER") return `${label} (${field.numberScale === 1 ? "1 decimal" : `${field.numberScale ?? 0} decimals`})`;
  if (field.options) {
    const active = field.options.filter((option) => !option.archived).length;
    return `${label} (${active === 1 ? "1 option" : `${active} options`})`;
  }
  return label;
}

const fieldMessages: Record<string, string> = {
  FIELD_LIMIT: "A record type holds at most 100 fields, archived ones included. Restore an archived field instead.",
  FIELD_IMMUTABLE: "A field's key, type and decimals cannot change once saved.",
  VERSION_CONFLICT: "Someone changed this field while you were editing. The latest fields are shown.",
};

/** A field failure in words; label and key conflicts are shown on their inputs instead. */
export function fieldFailure(error: unknown): { message: string; requestId?: string | undefined } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) return { message: fieldMessages[error.code] ?? error.message, requestId: error.requestId };
  return { message: failureMessage(error) };
}
