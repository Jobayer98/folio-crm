import { getCountryCallingCode, parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";
import { z } from "zod";
import { isPhoneRegion } from "./tenancy.js";

// Browser-safe wire validation for Customers (Customers specification BR-CUS-010 to BR-CUS-015; validation
// standards). The API re-validates with these same schemas; database constraints back the durable invariants.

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

/** BR-CUS-012: an absolute http or https URL. `javascript:`, `ftp:` and relative URLs are rejected (AC-CUS-006). */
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

const companyFields = {
  name: requiredText(200, "a company name"),
  domain,
  website,
  industry: optionalText(100),
  phone,
  phoneRegion,
  address,
  ownerMembershipId,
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

/** `listCompanies` query string (REQ-CUS-007, D57). Values arrive as strings. `page` and `cursor` are exclusive. */
export const listCompaniesQuery = z
  .strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: limit.optional(),
  sort: z.enum(companySorts).optional(),
  direction: z.enum(["asc", "desc"]).optional(),
  owner: z
    .string()
    .regex(/^(unassigned|[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/, "Choose an owner.")
    .transform((value) => value.toLowerCase())
    .optional(),
  status: z.enum(companyStatuses).optional(),
  q: z.string().min(1).max(100).optional(),
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,4}$/, "Use a page number from 1 to 10,000.")
    .transform(Number)
    .refine((value) => value <= 10000, "Use a page number from 1 to 10,000.")
    .optional(),
  })
  .refine((query) => query.page === undefined || query.cursor === undefined, {
    message: "Use either page or cursor, not both.",
    path: ["page"],
  });
export type ListCompaniesQuery = z.infer<typeof listCompaniesQuery>;
