import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { z } from "zod";
import { customFieldsInput, tagIdsInput } from "./customization.js";
import { isPhoneRegion } from "./tenancy.js";

// Browser-safe wire validation for Customers (BR-CUS-010 to BR-CUS-015). The API re-validates with these same schemas;
// database constraints back the durable invariants.

const CONTROL = /[\p{Cc}\p{Cs}]/u;
const SURROGATE = /\p{Cs}/u;
/** Control characters other than line feed (addresses keep line breaks, BR-CUS-010), or lone surrogates. */
const hasControlExceptNewline = (value: string) =>
  SURROGATE.test(value) ||
  Array.from(value).some((char) => {
    const code = char.codePointAt(0) ?? 0;
    return (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
  });
const codePoints = (value: string) => Array.from(value).length;

/** The earliest calendar date a person may enter on a record; anything before it is a typing mistake. */
export const earliestDate = "2000-01-01";
export const tooEarlyMessage = "Choose 1 January 2000 or later.";

/** Required single-line text: trimmed, 1–max code points, no control characters. */
const requiredText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .min(1, `Enter ${label}.`)
    .refine((value) => codePoints(value) <= max && !CONTROL.test(value), `Use up to ${max} characters without control characters.`);

/** Optional single-line text: trimmed; empty becomes null; null clears. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .refine((value) => codePoints(value) <= max && !CONTROL.test(value), `Use up to ${max} characters without control characters.`)
    .transform((value) => (value === "" ? null : value))
    .nullable();

const HOSTNAME = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** BR-CUS-012: a hostname such as example.com, stored lowercase; no scheme, path or port. */
const domain = z
  .string()
  .trim()
  .max(253, "Use up to 253 characters.")
  .transform((value, ctx) => {
    const lower = value.toLowerCase().replace(/\.$/, "");
    if (lower === "") return null;
    if (!HOSTNAME.test(lower)) {
      ctx.addIssue({ code: "custom", message: "Enter a domain such as example.com, without https:// or a path." });
      return z.NEVER;
    }
    return lower;
  })
  .nullable();

/** BR-CUS-012: an absolute http or https URL. `javascript:`, `ftp:` and relative URLs are rejected. */
export function isWebsite(value: string) {
  if (value.length > 2048 || /[\s\p{Cc}]/u.test(value) || !/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}

const website = z
  .string()
  .trim()
  .max(2048, "Use up to 2,048 characters.")
  .transform((value, ctx) => {
    if (value === "") return null;
    if (!isWebsite(value)) {
      ctx.addIssue({ code: "custom", message: "Enter a web address starting with http:// or https://." });
      return z.NEVER;
    }
    return value;
  })
  .nullable();

const address = z
  .string()
  .transform((value) => value.replace(/\r\n?/g, "\n").trim())
  .refine((value) => codePoints(value) <= 500 && !hasControlExceptNewline(value), "Use up to 500 characters.")
  .transform((value) => (value === "" ? null : value))
  .nullable();

/** Raw phone input; normalized to E.164 by `normalizePhone` with the region rule of BR-CUS-013. */
const phone = z.string().trim().max(32, "Use up to 32 characters.").nullable();
const phoneRegion = z.string().refine(isPhoneRegion, "Choose a valid country.");
const ownerMembershipId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a member.")
  .transform((value) => value.toLowerCase())
  .nullable();
const version = z.number().int().min(1).max(2147483647);

export type PhoneResult = { ok: true; e164: string | null } | { ok: false; message: string };

/**
 * BR-CUS-013: input with a leading + is read as international; otherwise in `region` (the region chosen in the
 * input, else the workspace's default phone region). Without a region, or when the number is not valid for it, the
 * input is rejected; it is never guessed. Empty input means no phone.
 */
export function normalizePhone(input: string | null, region: string | null | undefined): PhoneResult {
  const value = input?.trim() ?? "";
  if (value === "") return { ok: true, e164: null };
  const international = value.startsWith("+");
  if (!international && !region) {
    return { ok: false, message: "Choose the country for this number, or start it with + and the country code." };
  }
  const parsed = parsePhoneNumberFromString(value, international ? undefined : (region as CountryCode));
  if (!parsed?.isValid()) {
    return { ok: false, message: "This doesn't look like a valid phone number for the chosen country." };
  }
  return { ok: true, e164: parsed.number };
}

/** The international calling code for a region, such as "+44" for GB; empty when the library has none. */
export function callingCode(region: string) {
  try {
    return `+${getCountryCallingCode(region as CountryCode)}`;
  } catch {
    return "";
  }
}

/** Formats a stored E.164 number for display; falls back to the stored value. */
export function formatPhone(e164: string) {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}

/** A key of the workspace's lifecycle stage set, or null; the server checks it is an active option (BR-CFG-013). */
const lifecycleStage = z.string().regex(/^[A-Z0-9_]{1,40}$/, "Choose a stage from the list.").nullable();

const companyFields = {
  name: requiredText(200, "a company name"),
  domain,
  website,
  industry: optionalText(100),
  phone,
  phoneRegion,
  address,
  ownerMembershipId,
  lifecycleStage,
};

/** Single-field rules for inline validation in forms (the object schemas below use the same definitions). */
export const companyFieldRules = {
  name: companyFields.name,
  domain: companyFields.domain,
  website: companyFields.website,
  industry: companyFields.industry,
  address: companyFields.address,
};

/** `createCompany` (BR-CUS-010 to BR-CUS-015). Optional fields may be omitted. */
export const createCompanyInput = z.strictObject({
  name: companyFields.name,
  domain: companyFields.domain.optional(),
  website: companyFields.website.optional(),
  industry: companyFields.industry.optional(),
  phone: companyFields.phone.optional(),
  phoneRegion: companyFields.phoneRegion.optional(),
  address: companyFields.address.optional(),
  ownerMembershipId: companyFields.ownerMembershipId.optional(),
  lifecycleStage: companyFields.lifecycleStage.optional(),
  customFields: customFieldsInput.optional(),
  tagIds: tagIdsInput.optional(),
});
export type CreateCompanyInput = z.infer<typeof createCompanyInput>;

/** `updateCompany`: expectedVersion plus at least one change. */
export const updateCompanyInput = z
  .strictObject({
    expectedVersion: version,
    name: companyFields.name.optional(),
    domain: companyFields.domain.optional(),
    website: companyFields.website.optional(),
    industry: companyFields.industry.optional(),
    phone: companyFields.phone.optional(),
    phoneRegion: companyFields.phoneRegion.optional(),
    address: companyFields.address.optional(),
    ownerMembershipId: companyFields.ownerMembershipId.optional(),
    lifecycleStage: companyFields.lifecycleStage.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion" && key !== "phoneRegion"), {
    message: "Change at least one field.",
    path: ["body"],
  });
export type UpdateCompanyInput = z.infer<typeof updateCompanyInput>;

export const restoreCompanyInput = z.strictObject({ expectedVersion: version });

/** `archiveCompany` query string. */
export const archiveCompanyQuery = z.strictObject({
  expectedVersion: z
    .string()
    .regex(/^[1-9][0-9]{0,9}$/, "Use the version you loaded.")
    .transform(Number)
    .refine((value) => value <= 2147483647, "Use the version you loaded."),
});

const limit = z
  .string()
  .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
  .transform(Number)
  .refine((value) => value <= 100, "Use a whole number from 1 to 100.");

export const companySorts = ["name", "createdAt", "updatedAt"] as const;
export type CompanySort = (typeof companySorts)[number];
export const companyStatuses = ["active", "archived", "all"] as const;
export type CompanyStatus = (typeof companyStatuses)[number];

const uuidText = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** The list query both record lists share. Values arrive as strings. */
const listShape = {
  cursor: z.string().min(1).max(512).optional(),
  limit: limit.optional(),
  sort: z.enum(companySorts).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
  owner: z
    .string()
    .refine((value) => value === "unassigned" || uuidText.test(value), "Choose an owner.")
    .transform((value) => value.toLowerCase())
    .optional(),
  status: z.enum(companyStatuses).optional(),
  // A stage key, or "none" for records without one (BR-CFG-013).
  lifecycleStage: z
    .string()
    .regex(/^([A-Z0-9_]{1,40}|none)$/, "Choose a stage from the list.")
    .optional(),
  q: z.string().min(1).max(100).optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,4}$/, "Use a page number from 1 to 10,000.")
    .transform(Number)
    .refine((value) => value <= 10000, "Use a page number from 1 to 10,000.")
    .optional(),
};
/** `page` and `cursor` are exclusive. */
const onePaging = <T extends { page?: number | undefined; cursor?: string | undefined }>(query: T) =>
  query.page === undefined || query.cursor === undefined;
const pagingMessage = { message: "Use either page or cursor, not both.", path: ["page"] };

/** `listCompanies` query string. */
export const listCompaniesQuery = z.strictObject(listShape).refine(onePaging, pagingMessage);
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuery>;

/** `listContacts` query string: the company list's filters plus `companyId`. */
export const listContactsQuery = z
  .strictObject({
    ...listShape,
    companyId: z
      .string()
      .regex(uuidText, "Choose a company.")
      .transform((value) => value.toLowerCase())
      .optional(),
  })
  .refine(onePaging, pagingMessage);
export type ListContactsQuery = z.infer<typeof listContactsQuery>;
export type ContactSort = CompanySort;

/**
 * BR-CUS-014: an email is trimmed and kept as typed for display; it must be at most 254 bytes and pass the practical
 * syntax check. The database derives the lowercase form used for uniqueness.
 */
const email = z
  .string()
  .trim()
  .transform((value, ctx) => {
    if (value === "") return null;
    if (new TextEncoder().encode(value).length > 254) {
      ctx.addIssue({ code: "custom", message: "Use an email address of up to 254 bytes." });
      return z.NEVER;
    }
    if (!z.email().safeParse(value.toLowerCase()).success) {
      ctx.addIssue({ code: "custom", message: "Enter a valid email address." });
      return z.NEVER;
    }
    return value;
  })
  .nullable();

const companyId = z
  .string()
  .regex(uuidText, "Choose a company.")
  .transform((value) => value.toLowerCase())
  .nullable();

const contactFields = {
  firstName: optionalText(200),
  lastName: requiredText(200, "a last name"),
  email,
  phone,
  phoneRegion,
  jobTitle: optionalText(200),
  companyId,
  ownerMembershipId,
  lifecycleStage,
};

/** Single-field rules for inline validation in forms (the object schemas below use the same definitions). */
export const contactFieldRules = {
  firstName: contactFields.firstName,
  lastName: contactFields.lastName,
  email: contactFields.email,
  jobTitle: contactFields.jobTitle,
};

export const lastNameMessage = "Enter a last name.";
/** BR-CUS-011: the group rule "email or phone", reported under this key. */
export const contactMethodField = "emailOrPhone";
export const contactMethodMessage = "Enter an email address or a phone number.";

/** An email or a phone number is given (phone counts as typed; the server normalizes it). */
export const hasContactMethod = (input: { email?: string | null | undefined; phone?: string | null | undefined }) =>
  Boolean(input.email || input.phone?.trim());

/**
 * `createContact` (BR-CUS-011 to BR-CUS-015): a last name and an email or phone are required; every other field is
 * optional and may be omitted.
 */
export const createContactInput = z
  .strictObject({
    firstName: contactFields.firstName.optional(),
    lastName: contactFields.lastName,
    email: contactFields.email.optional(),
    phone: contactFields.phone.optional(),
    phoneRegion: contactFields.phoneRegion.optional(),
    jobTitle: contactFields.jobTitle.optional(),
    companyId: contactFields.companyId.optional(),
    ownerMembershipId: contactFields.ownerMembershipId.optional(),
    lifecycleStage: contactFields.lifecycleStage.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .refine(hasContactMethod, { message: contactMethodMessage, path: [contactMethodField] });
export type CreateContactInput = z.infer<typeof createContactInput>;

/**
 * `updateContact`: expectedVersion plus at least one change. The last name can change but never be cleared; the
 * email-or-phone rule is checked against the stored contact.
 */
export const updateContactInput = z
  .strictObject({
    expectedVersion: version,
    firstName: contactFields.firstName.optional(),
    lastName: contactFields.lastName.optional(),
    email: contactFields.email.optional(),
    phone: contactFields.phone.optional(),
    phoneRegion: contactFields.phoneRegion.optional(),
    jobTitle: contactFields.jobTitle.optional(),
    companyId: contactFields.companyId.optional(),
    ownerMembershipId: contactFields.ownerMembershipId.optional(),
    lifecycleStage: contactFields.lifecycleStage.optional(),
    customFields: customFieldsInput.optional(),
    tagIds: tagIdsInput.optional(),
  })
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion" && key !== "phoneRegion"), {
    message: "Change at least one field.",
    path: ["body"],
  });
export type UpdateContactInput = z.infer<typeof updateContactInput>;

export const restoreContactInput = restoreCompanyInput;
export const archiveContactQuery = archiveCompanyQuery;

/** A contact's display name: first and last name; the first name may be absent (BR-CUS-011). Contacts created before
 * May have no last name either. */
export function contactName(contact: { firstName: string | null; lastName: string | null }) {
  return [contact.firstName, contact.lastName].filter(Boolean).join(" ");
}

/** Field rules other record contracts reuse (Leads: BR-LEA-010 and BR-LEA-011 follow the contact rules). */
export const recordFields = {
  optionalText,
  requiredText,
  email,
  phone,
  phoneRegion,
  ownerMembershipId,
  version,
  cursor: listShape.cursor,
  limit: listShape.limit,
  direction: listShape.direction,
  owner: listShape.owner,
  q: listShape.q,
  page: listShape.page,
};

/** The most duplicate hints any hint operation returns. */
export const duplicateHintLimit = 5;

const hintId = z
  .string()
  .regex(uuidText, "Use a valid ID.")
  .transform((value) => value.toLowerCase())
  .optional();
/** Hint text: trimmed, 1–max code points, so a 200-code-point name with emoji is still accepted (BR-CUS-010). */
const hintText = (max: number) =>
  z
    .string()
    .trim()
    .min(1, "Enter a value.")
    .refine((value) => codePoints(value) <= max, `Use up to ${max} characters.`)
    .optional();

/**
 * `findDuplicateContacts` and `findDuplicateLeads` query string: an email, a phone or both.
 * Values are matched, not validated as fields: hints run while typing, so a value that is not yet a valid email or
 * phone simply matches nothing.
 */
export const findDuplicatePeopleQuery = z
  .strictObject({
    email: hintText(254),
    phone: hintText(32),
    phoneRegion: phoneRegion.optional(),
    excludeId: hintId,
  })
  .refine((query) => query.email !== undefined || query.phone !== undefined, {
    message: "Send an email address, a phone number or both.",
    path: ["query"],
  });
export type FindDuplicatePeopleQuery = z.infer<typeof findDuplicatePeopleQuery>;
export const findDuplicateContactsQuery = findDuplicatePeopleQuery;
export type FindDuplicateContactsQuery = FindDuplicatePeopleQuery;

/** `findDuplicateCompanies` query string: a name, a domain or both. */
export const findDuplicateCompaniesQuery = z
  .strictObject({
    name: hintText(200),
    domain: hintText(253),
    excludeId: hintId,
  })
  .refine((query) => query.name !== undefined || query.domain !== undefined, {
    message: "Send a company name, a domain or both.",
    path: ["query"],
  });
export type FindDuplicateCompaniesQuery = z.infer<typeof findDuplicateCompaniesQuery>;

/** A typed domain as stored (BR-CUS-012), or null when it is not yet a valid hostname and so cannot match. */
export function hintDomain(value: string): string | null {
  const parsed = domain.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Built-in fields a merge resolves side by side (BR-CUS-023); custom fields add `customFields.<key>`. */
export const contactMergeFields = ["firstName", "lastName", "email", "phone", "jobTitle", "companyId", "lifecycleStage", "ownerMembershipId"] as const;
export const companyMergeFields = ["name", "domain", "website", "industry", "phone", "address", "lifecycleStage", "ownerMembershipId"] as const;
export const mergeSides = ["SURVIVOR", "LOSER"] as const;
const mergeFieldKey = /^(?:[a-zA-Z]{1,40}|customFields\.[a-z][a-z0-9_]{0,39})$/;
const recordId = z.string().uuid("Choose a record.");

/** `previewMerge`: both records side by side and what would move; nothing changes. */
export const previewMergeInput = z
  .strictObject({ survivorId: recordId, loserId: recordId })
  .refine((input) => input.survivorId.toLowerCase() !== input.loserId.toLowerCase(), { message: "Choose two different records.", path: ["loserId"] });
export type PreviewMergeInput = z.infer<typeof previewMergeInput>;

/** `mergeRecords` (BR-CUS-022 to BR-CUS-024): the winning side per field; an omitted field keeps the survivor's value. */
export const mergeRecordsInput = z
  .strictObject({
    survivorId: recordId,
    loserId: recordId,
    resolution: z
      .record(z.string().regex(mergeFieldKey, "Unknown field."), z.enum(mergeSides))
      .refine((value) => Object.keys(value).length <= 100, "Too many fields."),
    expectedVersions: z.strictObject({ survivor: version, loser: version }),
  })
  .refine((input) => input.survivorId.toLowerCase() !== input.loserId.toLowerCase(), { message: "Choose two different records.", path: ["loserId"] });
export type MergeRecordsInput = z.infer<typeof mergeRecordsInput>;
