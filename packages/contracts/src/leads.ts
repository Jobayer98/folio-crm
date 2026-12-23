import { z } from "zod";
import { customFieldsInput, tagIdsInput } from "./customization.js";
import {
  contactMethodField,
  contactMethodMessage,
  duplicateHintLimit,
  formatPhone,
  hasContactMethod,
  lastNameMessage,
  recordFields,
} from "./customers.js";
import { dealFieldRules } from "./sales.js";

// Browser-safe wire validation for Leads (BR-LEA-010 to BR-LEA-016, BR-LEA-020). The API re-validates with these same
// schemas; database constraints back the durable invariants.

export const leadStatuses = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "DISQUALIFIED"] as const;
export type LeadStatus = (typeof leadStatuses)[number];

/** BR-LEA-012: the ten sources every workspace's LEAD_SOURCE option set starts with (BR-CFG-014). */
export const leadSources = [
  "WEBSITE",
  "REFERRAL",
  "PHONE",
  "EMAIL",
  "WALK_IN",
  "EVENT",
  "SOCIAL_MEDIA",
  "ADVERTISING",
  "PARTNER",
  "OTHER",
] as const;
export type LeadSource = (typeof leadSources)[number];

/** BR-LEA-015: Converted and Disqualified are final. */
export const isFinalLead = (status: LeadStatus) => status === "CONVERTED" || status === "DISQUALIFIED";

/**
 * BR-LEA-013: the status changes `transitionLead` allows. Forward: New → Contacted, New → Qualified, Contacted →
 * Qualified. Corrections, one step back: Contacted → New, Qualified → Contacted. Any open status → Disqualified (with a
 * reason). Qualified → Converted happens only through conversion, so it is not listed here.
 */
export const leadTransitions: Readonly<Record<LeadStatus, readonly LeadStatus[]>> = {
  NEW: ["CONTACTED", "QUALIFIED", "DISQUALIFIED"],
  CONTACTED: ["NEW", "QUALIFIED", "DISQUALIFIED"],
  QUALIFIED: ["CONTACTED", "DISQUALIFIED"],
  CONVERTED: [],
  DISQUALIFIED: [],
};
export const canTransition = (from: LeadStatus, to: LeadStatus) => leadTransitions[from].includes(to);
/** A step back, which the UI labels as a correction. */
export const isCorrection = (from: LeadStatus, to: LeadStatus) =>
  (from === "CONTACTED" && to === "NEW") || (from === "QUALIFIED" && to === "CONTACTED");

export { contactMethodField, contactMethodMessage, duplicateHintLimit, hasContactMethod, lastNameMessage };
export const reasonMessage = "Enter a reason of up to 500 characters.";

const { optionalText, requiredText, email, phone, phoneRegion, ownerMembershipId, version } = recordFields;
// A key of the workspace's lead source set; the server checks it is an active option (BR-CFG-014).
const source = z.string().regex(/^[A-Z0-9_]{1,40}$/, "Choose a source from the list.").nullable();

const leadFields = {
  firstName: optionalText(200),
  lastName: requiredText(200, "a last name"),
  companyName: optionalText(200),
  email,
  phone,
  phoneRegion,
  source,
};

/** Single-field rules for inline validation in forms (the object schemas below use the same definitions). */
export const leadFieldRules = {
  firstName: leadFields.firstName,
  lastName: leadFields.lastName,
  companyName: leadFields.companyName,
  email: leadFields.email,
};

/**
 * `createLead` (BR-LEA-010 to BR-LEA-012, BR-LEA-016): a last name and an email or phone are required; the company name
 * is optional (B2C leads have none); every other field may be omitted.
 */
const newLead = z.strictObject({
  firstName: leadFields.firstName.optional(),
  lastName: leadFields.lastName,
  companyName: leadFields.companyName.optional(),
  email: leadFields.email.optional(),
  phone: leadFields.phone.optional(),
  phoneRegion: leadFields.phoneRegion.optional(),
  source: leadFields.source.optional(),
  ownerMembershipId: ownerMembershipId.optional(),
  customFields: customFieldsInput.optional(),
  tagIds: tagIdsInput.optional(),
});
export const createLeadInput = newLead.refine(hasContactMethod, { message: contactMethodMessage, path: [contactMethodField] });
export type CreateLeadInput = z.infer<typeof createLeadInput>;

/** `publicCreateLead`: the same, or `owner: "route"` to let the workspace's routing rules choose (BR-AUT-013). */
export const publicCreateLeadInput = newLead
  .extend({ owner: z.literal("route", "Use \"route\", or leave it out.").optional() })
  .refine(hasContactMethod, { message: contactMethodMessage, path: [contactMethodField] })
  .refine((input) => input.owner === undefined || input.ownerMembershipId === undefined, { message: "Name an owner or ask for routing, not both.", path: ["owner"] });

/**
 * `updateLead`: expectedVersion plus at least one change. The last name can change but never be cleared; the
 * email-or-phone rule is checked against the stored lead.
 */
export const updateLeadInput = z
  .strictObject({
    expectedVersion: version,
    firstName: leadFields.firstName.optional(),
    lastName: leadFields.lastName.optional(),
    companyName: leadFields.companyName.optional(),
    email: leadFields.email.optional(),
    phone: leadFields.phone.optional(),
    phoneRegion: leadFields.phoneRegion.optional(),
    source: leadFields.source.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion" && key !== "phoneRegion"), {
    message: "Change at least one field.",
    path: ["body"],
  });
export type UpdateLeadInput = z.infer<typeof updateLeadInput>;

/** `assignLead` (BR-LEA-016): the new owner, or null to unassign. */
export const assignLeadInput = z.strictObject({
  expectedVersion: version,
  ownerMembershipId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a member.")
    .transform((value) => value.toLowerCase())
    .nullable(),
});
export type AssignLeadInput = z.infer<typeof assignLeadInput>;

const CONTROL_EXCEPT_NEWLINE = (value: string) =>
  /\p{Cs}/u.test(value) ||
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
  });

/** BR-LEA-014: free text, 1–500 code points, line breaks kept. */
export const disqualificationReason = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => value.length > 0 && Array.from(value).length <= 500 && !CONTROL_EXCEPT_NEWLINE(value), reasonMessage);

/** `transitionLead`: the table is checked by the API (409); the reason belongs to DISQUALIFIED only (400). */
export const transitionLeadInput = z
  .strictObject({
    expectedVersion: version,
    toStatus: z.enum(leadStatuses, { error: "Choose a status." }),
    reason: disqualificationReason.optional(),
  })
  .superRefine((input, ctx) => {
    if (input.toStatus === "DISQUALIFIED" && input.reason === undefined) {
      ctx.addIssue({ code: "custom", message: reasonMessage, path: ["reason"] });
    }
    if (input.toStatus !== "DISQUALIFIED" && input.reason !== undefined) {
      ctx.addIssue({ code: "custom", message: "A reason is only given when disqualifying.", path: ["reason"] });
    }
  });
export type TransitionLeadInput = z.infer<typeof transitionLeadInput>;

export const restoreLeadInput = z.strictObject({ expectedVersion: version });
export const archiveLeadQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Use the version you loaded.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Use the version you loaded."),
});

export const leadSorts = ["createdAt", "updatedAt", "name"] as const;
export type LeadSort = (typeof leadSorts)[number];
export const leadArchivedFilters = ["false", "true", "all"] as const;

/** `listLeads` query string. `status` may repeat; `page` and `cursor` are exclusive. */
export const listLeadsQuery = z
  .strictObject({
    cursor: recordFields.cursor,
    limit: recordFields.limit,
    sort: z.enum(leadSorts).optional(),
    direction: recordFields.direction,
    status: z
      .union([z.enum(leadStatuses), z.array(z.enum(leadStatuses)).min(1).max(5)])
      .transform((value) => [...new Set(Array.isArray(value) ? value : [value])].sort())
      .optional(),
    owner: recordFields.owner,
    source: z.string().regex(/^[A-Z0-9_]{1,40}$/, "Choose a source from the list.").optional(),
    q: recordFields.q,
    archived: z.enum(leadArchivedFilters).optional(),
    page: recordFields.page,
  })
  .refine((query) => query.page === undefined || query.cursor === undefined, {
    message: "Use either page or cursor, not both.",
    path: ["page"],
  });
export type ListLeadsQuery = z.infer<typeof listLeadsQuery>;

/**
 * BR-LEA-020: the first and last name; if both are empty, the company name; then the email; then the phone, shown
 * in international format.
 */
export function leadName(lead: {
  firstName: string | null;
  lastName: string | null;
  companyName: string | null;
  email: string | null;
  phone: string | null;
}) {
  const person = [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  return person || lead.companyName || lead.email || (lead.phone ? formatPhone(lead.phone) : "");
}

/** `findDuplicateLeads` query string: the same shape as `findDuplicateContacts`. */
export { findDuplicatePeopleQuery as findDuplicateLeadsQuery, type FindDuplicatePeopleQuery as FindDuplicateLeadsQuery } from "./customers.js";

// Lead conversion (BR-LEA-017, BR-LEA-018).

const conversionId = (message: string) =>
  z
    .string({ error: message })
    .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/, message)
    .transform((value) => value.toLowerCase());

/** The new contact's fields (mapping: first and last name, email, phone), with the contact create rules. */
export const convertContactFields = z
  .strictObject({
    firstName: optionalText(200).optional(),
    lastName: requiredText(200, "a last name"),
    email: email.optional(),
    phone: phone.optional(),
    phoneRegion: phoneRegion.optional(),
  })
  .refine(hasContactMethod, { message: contactMethodMessage, path: [contactMethodField] });

/** The new company's fields (mapping: the lead's company name). */
export const convertCompanyFields = z.strictObject({ name: requiredText(200, "a company name") });

/** The optional deal: title, amount, pipeline and an Open stage (BR-SAL-014, BR-SAL-015). */
export const convertDealFields = z.strictObject({
  title: dealFieldRules.title,
  amount: dealFieldRules.amount,
  pipelineId: conversionId("Choose a pipeline."),
  stageId: conversionId("Choose a stage."),
});

export const contactModes = ["create", "reuse"] as const;
export const companyModes = ["none", "create", "reuse"] as const;
export const reuseMessage = { contact: "Choose a contact.", company: "Choose a company." } as const;

/**
 * `convertLead` body: the contact is created from `fields` or reused by `id`; the company is none, created from
 * `fields` or reused by `id`; the deal is optional. Each mode takes exactly its own member (400 otherwise).
 */
export const convertLeadInput = z
  .strictObject({
    contact: z.strictObject({
      mode: z.enum(contactModes, { error: "Choose whether to create or reuse a contact." }),
      id: conversionId(reuseMessage.contact).optional(),
      fields: convertContactFields.optional(),
    }),
    company: z.strictObject({
      mode: z.enum(companyModes, { error: "Choose no company, a new one or an existing one." }),
      id: conversionId(reuseMessage.company).optional(),
      fields: convertCompanyFields.optional(),
    }),
    deal: convertDealFields.optional(),
  })
  .superRefine((input, ctx) => {
    const check = (part: "contact" | "company", mode: string, id: unknown, fields: unknown) => {
      if (mode === "reuse" && id === undefined) ctx.addIssue({ code: "custom", path: [part, "id"], message: reuseMessage[part] });
      if (mode !== "reuse" && id !== undefined) ctx.addIssue({ code: "custom", path: [part, "id"], message: "Send an ID only to reuse a record." });
      if (mode === "create" && fields === undefined) ctx.addIssue({ code: "custom", path: [part, "fields"], message: "Enter the new record's details." });
      if (mode !== "create" && fields !== undefined) ctx.addIssue({ code: "custom", path: [part, "fields"], message: "Send fields only to create a record." });
    };
    check("contact", input.contact.mode, input.contact.id, input.contact.fields);
    check("company", input.company.mode, input.company.id, input.company.fields);
  });
export type ConvertLeadInput = z.infer<typeof convertLeadInput>;
