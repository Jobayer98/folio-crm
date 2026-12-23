import { z } from "zod";
import { normalizePhone } from "./customers.js";
import { isPhoneRegion } from "./tenancy.js";

/** Attribution a submission may keep (Acquisition §F); values are text of at most 500 characters. */
export const attributionKeys = [
  "campaign",
  "adSet",
  "ad",
  "clickId",
  "landingUrl",
  "referrer",
  "utmSource",
  "utmMedium",
  "utmCampaign",
  "utmTerm",
  "utmContent",
] as const;
export type AttributionKey = (typeof attributionKeys)[number];

export const leadTargets = ["firstName", "lastName", "fullName", "companyName", "email", "phone", "submittedAt", "consentTextRef"] as const;
export const mappingTargets = [...leadTargets, ...attributionKeys.map((key) => `attribution.${key}` as const)] as const;
export type MappingTarget = (typeof mappingTargets)[number];

/** The closed list of reasons a submission is rejected (Acquisition §11). */
export const rejectionCodes = [
  "PATH_NOT_SCALAR",
  "LAST_NAME_MISSING",
  "EMAIL_OR_PHONE_MISSING",
  "EMAIL_INVALID",
  "PHONE_INVALID",
  "FIELD_TOO_LONG",
  "SOURCE_NOT_CONFIGURED",
  "SOURCE_NOT_ACTIVE",
  "PAYLOAD_NOT_JSON",
  "SPAM_SUSPECTED",
  "CONSENT_MISSING",
] as const;
export type RejectionCode = (typeof rejectionCodes)[number];
export type MappingWarning = "PATH_MISSING" | "VALUE_NOT_IN_TABLE" | "DATE_INVALID" | "TRUNCATED";

const MAX_RULES = 50;
const MAX_RULES_BYTES = 16 * 1024;
const MAX_SEGMENTS = 10;
const MAX_PATH = 200;
const segment = /^[A-Za-z0-9_-]+$/;
/** Lead fields' length limits (BR-LEA-010) and the submission's own (Acquisition §F). */
const limits = { firstName: 200, lastName: 200, companyName: 200, consentTextRef: 200, attribution: 500 } as const;

const path = z
  .string()
  .min(1, "Enter the incoming field.")
  .max(MAX_PATH, `Use a path of up to ${MAX_PATH} characters.`)
  .refine((value) => {
    const parts = value.split(".");
    return parts.length <= MAX_SEGMENTS && parts.every((part) => segment.test(part));
  }, `Use up to ${MAX_SEGMENTS} parts of letters, digits, - or _, separated by dots.`);

const transform = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("trim") }),
  z.strictObject({ op: z.literal("collapseSpaces") }),
  z.strictObject({ op: z.literal("lowercase") }),
  z.strictObject({ op: z.literal("phone"), region: z.string().refine(isPhoneRegion, "Choose a valid country.").optional() }),
  z.strictObject({
    op: z.literal("mapValue"),
    table: z
      .record(z.string().max(200), z.string().max(200))
      .refine((table) => Object.keys(table).length >= 1 && Object.keys(table).length <= 50, "Use 1 to 50 values."),
    otherwise: z.enum(["keep", "empty"]).optional(),
  }),
  z.strictObject({ op: z.literal("default"), value: z.string().min(1).max(500) }),
  z.strictObject({ op: z.literal("truncate"), length: z.number().int().min(1).max(500) }),
]);
export type Transform = z.infer<typeof transform>;

export const mappingRule = z.strictObject({
  from: path,
  to: z.enum(mappingTargets, { error: "Choose a Folio field." }),
  transforms: z.array(transform).max(10, "Use up to 10 steps.").optional(),
});
export type MappingRule = z.infer<typeof mappingRule>;

/** A mapping's rules (Acquisition §11): at most 50, one per target, `fullName` or first and last name, 16 KiB. */
export const mappingRules = z
  .array(mappingRule)
  .min(1, "Map at least one field.")
  .max(MAX_RULES, `Use up to ${MAX_RULES} rules.`)
  .superRefine((rules, ctx) => {
    const seen = new Map<string, number>();
    rules.forEach((rule, place) => {
      const first = seen.get(rule.to);
      if (first !== undefined) ctx.addIssue({ code: "custom", path: [place, "to"], message: "Each Folio field is mapped once." });
      else seen.set(rule.to, place);
    });
    const full = rules.findIndex((rule) => rule.to === "fullName");
    const split = rules.findIndex((rule) => rule.to === "firstName" || rule.to === "lastName");
    if (full >= 0 && split >= 0) {
      ctx.addIssue({ code: "custom", path: [Math.max(full, split), "to"], message: "Use the full name or first and last name, not both." });
    }
    if (new TextEncoder().encode(JSON.stringify(rules)).length > MAX_RULES_BYTES) {
      ctx.addIssue({ code: "custom", path: [], message: "The mapping is larger than 16 KiB." });
    }
  });

/** BR-ACQ-004: the mapping can produce a last name and an email or phone. */
export function mappingComplete(rules: readonly MappingRule[]) {
  const targets = new Set(rules.map((rule) => rule.to));
  return (targets.has("lastName") || targets.has("fullName")) && (targets.has("email") || targets.has("phone"));
}

export interface MappedLead {
  firstName?: string;
  lastName?: string;
  companyName?: string;
  email?: string;
  phone?: string;
  submittedAt?: string;
  consentTextRef?: string;
  attribution: Partial<Record<AttributionKey, string>>;
}
export interface MappingResult {
  fields: MappedLead;
  errors: { target: string; code: RejectionCode }[];
  warnings: { target: string; code: MappingWarning }[];
}

/** Reads a path's value as text; undefined when missing, null for an object or array. */
function read(body: unknown, from: string): string | undefined | null {
  let node: unknown = body;
  for (const part of from.split(".")) {
    if (Array.isArray(node) && /^\d+$/.test(part)) node = node[Number(part)];
    else if (node && typeof node === "object" && !Array.isArray(node) && Object.hasOwn(node, part)) node = (node as Record<string, unknown>)[part];
    else return undefined;
  }
  if (node === null || node === undefined) return undefined;
  if (typeof node === "object") return null;
  return String(node);
}

/**
 * Applies a mapping to a JSON body (Acquisition §11). Nothing is evaluated: values are read by path and passed through
 * the fixed transforms. The result holds what Leads would receive, the errors that would reject the submission and
 * warnings worth showing. `defaultRegion` is the workspace's phone region.
 */
export function applyMapping(rules: readonly MappingRule[], body: unknown, defaultRegion: string | null): MappingResult {
  const result: MappingResult = { fields: { attribution: {} }, errors: [], warnings: [] };
  for (const rule of rules) {
    const raw = read(body, rule.from);
    if (raw === null) {
      result.errors.push({ target: rule.to, code: "PATH_NOT_SCALAR" });
      continue;
    }
    let value = raw ?? "";
    let phoneDone = false;
    for (const step of rule.transforms ?? []) {
      if (step.op === "trim") value = value.trim();
      else if (step.op === "collapseSpaces") value = value.replace(/\s+/g, " ");
      else if (step.op === "lowercase") value = value.toLowerCase();
      else if (step.op === "default") value = value.trim() === "" ? step.value : value;
      else if (step.op === "truncate") value = Array.from(value).slice(0, step.length).join("");
      else if (step.op === "mapValue") {
        if (value === "") continue;
        if (Object.hasOwn(step.table, value)) value = step.table[value] as string;
        else {
          result.warnings.push({ target: rule.to, code: "VALUE_NOT_IN_TABLE" });
          if (step.otherwise === "empty") value = "";
        }
      } else if (step.op === "phone" && value.trim() !== "") {
        const phone = normalizePhone(value, step.region ?? defaultRegion);
        phoneDone = true;
        if (!phone.ok) {
          result.errors.push({ target: rule.to, code: "PHONE_INVALID" });
          value = "";
        } else value = phone.e164 ?? "";
      }
    }
    if (raw === undefined && value === "") {
      result.warnings.push({ target: rule.to, code: "PATH_MISSING" });
      continue;
    }
    value = value.trim();
    if (value === "") continue;
    assign(result, rule.to, value, defaultRegion, phoneDone);
  }
  if (!result.fields.lastName) result.errors.push({ target: "lastName", code: "LAST_NAME_MISSING" });
  if (!result.fields.email && !result.fields.phone && !result.errors.some((error) => error.target === "email" || error.target === "phone")) {
    result.errors.push({ target: "emailOrPhone", code: "EMAIL_OR_PHONE_MISSING" });
  }
  return result;
}

function assign(result: MappingResult, to: MappingTarget, value: string, defaultRegion: string | null, phoneDone: boolean) {
  const length = Array.from(value).length;
  if (to.startsWith("attribution.")) {
    const key = to.slice("attribution.".length) as AttributionKey;
    if (length > limits.attribution) result.warnings.push({ target: to, code: "TRUNCATED" });
    result.fields.attribution[key] = Array.from(value).slice(0, limits.attribution).join("");
    return;
  }
  if (to === "fullName") {
    const words = value.split(/\s+/);
    const last = words.pop() as string;
    if (Array.from(last).length > limits.lastName || Array.from(words.join(" ")).length > limits.firstName) {
      result.errors.push({ target: to, code: "FIELD_TOO_LONG" });
      return;
    }
    result.fields.lastName = last;
    if (words.length) result.fields.firstName = words.join(" ");
    return;
  }
  if (to === "email") {
    if (new TextEncoder().encode(value).length > 254 || !z.email().safeParse(value.toLowerCase()).success) {
      result.errors.push({ target: to, code: "EMAIL_INVALID" });
      return;
    }
    result.fields.email = value;
    return;
  }
  if (to === "phone") {
    if (phoneDone) {
      result.fields.phone = value;
      return;
    }
    const phone = normalizePhone(value, defaultRegion);
    if (!phone.ok || !phone.e164) result.errors.push({ target: to, code: "PHONE_INVALID" });
    else result.fields.phone = phone.e164;
    return;
  }
  if (to === "submittedAt") {
    if (Number.isNaN(Date.parse(value))) result.warnings.push({ target: to, code: "DATE_INVALID" });
    else result.fields.submittedAt = new Date(Date.parse(value)).toISOString();
    return;
  }
  const limit = limits[to as keyof typeof limits];
  if (length > limit) {
    result.errors.push({ target: to, code: "FIELD_TOO_LONG" });
    return;
  }
  result.fields[to as "firstName" | "lastName" | "companyName" | "consentTextRef"] = value;
}

const displayName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine(
    (value) => Array.from(value).length <= 100 && !/[\p{Cc}\p{Cs}]/u.test(value),
    "Use up to 100 characters without control characters.",
  );
const uuid = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a member.")
  .transform((value) => value.toLowerCase());
const version = z.number().int().min(1).max(2147483647);
// A key of the workspace's lead source set; the server checks it is an active option (BR-CFG-014).
const leadSource = z.string().regex(/^[A-Z0-9_]{1,40}$/, "Choose a lead source from the list.");

export const captureSourceStatuses = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const;

/** Who gets a source's leads: its default owner (or nobody), or whoever the workspace's routing rules choose. */
export const captureOwnerSettings = ["MEMBER", "ROUTING"] as const;
export type CaptureOwnerSetting = (typeof captureOwnerSettings)[number];
const ownerSetting = z.enum(captureOwnerSettings, "Choose who gets the leads.");
/** With routing rules, a default owner has no meaning. */
export const oneOwnerRule = {
  check: (input: { ownerSetting?: CaptureOwnerSetting | undefined; defaultOwnerMembershipId?: string | null | undefined }) => input.ownerSetting !== "ROUTING" || !input.defaultOwnerMembershipId,
  problem: { message: "Name an owner or use the routing rules, not both.", path: ["defaultOwnerMembershipId"] as PropertyKey[] },
};
export const newCaptureSource = z.strictObject({
  connectionId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Choose a connection."),
  displayName,
  leadSource,
  ownerSetting: ownerSetting.optional(),
  defaultOwnerMembershipId: uuid.nullable().optional(),
});

/** `createCaptureSource`. */
export const createCaptureSourceInput = newCaptureSource.refine(oneOwnerRule.check, oneOwnerRule.problem);
export type CreateCaptureSourceInput = z.infer<typeof createCaptureSourceInput>;

/** `updateCaptureSource`: at least one change. Naming a default owner ends the use of routing rules. */
export const updateCaptureSourceInput = z
  .strictObject({ expectedVersion: version, displayName: displayName.optional(), leadSource: leadSource.optional(), ownerSetting: ownerSetting.optional(), defaultOwnerMembershipId: uuid.nullable().optional() })
  .refine(oneOwnerRule.check, oneOwnerRule.problem)
  .refine((input) => Object.keys(input).some((key) => key !== "expectedVersion"), { message: "Change at least one field.", path: ["body"] });
export type UpdateCaptureSourceInput = z.infer<typeof updateCaptureSourceInput>;

export const captureSourceVersionInput = z.strictObject({ expectedVersion: version });

/** `saveCaptureMapping`. */
export const saveCaptureMappingInput = z.strictObject({ expectedVersion: version, rules: mappingRules });

/** `testCaptureMapping`: the sample is a JSON object of at most 64 KiB, checked by the server. */
export const testCaptureMappingInput = z.strictObject({ rules: mappingRules, sample: z.record(z.string(), z.unknown()) });

export const listCaptureSourcesQuery = z.strictObject({
  connectionId: z
    .string()
    .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Use a connection ID.")
    .optional(),
  status: z.enum(captureSourceStatuses).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListCaptureSourcesQuery = z.infer<typeof listCaptureSourcesQuery>;

/** The request around a mapping: the rules themselves are checked by the grammar, which names the failing rule. */
export const saveCaptureMappingEnvelope = z.strictObject({ expectedVersion: version, rules: z.unknown() });
export const testCaptureMappingEnvelope = z.strictObject({ rules: z.unknown(), sample: z.unknown() });

export const submissionOutcomes = ["CREATED", "REJECTED"] as const;

/** `listSourceSubmissions`: newest first, optionally by outcome. */
export const listSourceSubmissionsQuery = z.strictObject({
  outcome: z.enum(submissionOutcomes).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListSourceSubmissionsQuery = z.infer<typeof listSourceSubmissionsQuery>;
