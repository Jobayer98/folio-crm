import { z } from "zod";
import { isCalendarDay } from "./analytics.js";
import { registration } from "./auth.js";

// Browser-safe wire validation for Tenancy (BR-TEN-020, BR-TEN-021).
// The server re-validates with these same schemas; database constraints back the durable invariants.

/**
 * Active ISO 4217 currencies with exactly two minor units (BR-TEN-020), as of 2026-12. Excluded on purpose: zero- and
 * three-decimal currencies (for example JPY, KRW, KWD, BHD), funds, metals and testing codes (X-codes other than XCD
 * and XCG), and withdrawn codes (for example ANG, BGN, HRK, SLL, ZWL).
 */
export const workspaceCurrencies = [
  "AED", "AFN", "ALL", "AMD", "AOA", "ARS", "AUD", "AWG", "AZN", "BAM", "BBD", "BDT", "BMD", "BND", "BOB", "BRL",
  "BSD", "BTN", "BWP", "BYN", "BZD", "CAD", "CDF", "CHF", "CNY", "COP", "CRC", "CUP", "CVE", "CZK", "DKK", "DOP",
  "DZD", "EGP", "ERN", "ETB", "EUR", "FJD", "FKP", "GBP", "GEL", "GHS", "GIP", "GMD", "GTQ", "GYD", "HKD", "HNL",
  "HTG", "HUF", "IDR", "ILS", "INR", "IRR", "JMD", "KES", "KGS", "KHR", "KPW", "KYD", "KZT", "LAK", "LBP", "LKR",
  "LRD", "LSL", "MAD", "MDL", "MGA", "MKD", "MMK", "MNT", "MOP", "MRU", "MUR", "MVR", "MWK", "MXN", "MYR", "MZN",
  "NAD", "NGN", "NIO", "NOK", "NPR", "NZD", "PAB", "PEN", "PGK", "PHP", "PKR", "PLN", "QAR", "RON", "RSD", "RUB",
  "SAR", "SBD", "SCR", "SDG", "SEK", "SGD", "SHP", "SLE", "SOS", "SRD", "SSP", "STN", "SVC", "SYP", "SZL", "THB",
  "TJS", "TMT", "TOP", "TRY", "TTD", "TWD", "TZS", "UAH", "USD", "UYU", "UZS", "VED", "VES", "WST", "XCD", "XCG",
  "ZAR", "ZMW", "ZWG",
] as const;

/** Officially assigned ISO 3166-1 alpha-2 codes (249). `UK`, `EU` and user-assigned codes such as `XX` are not. */
export const phoneRegions = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ", "BA", "BB", "BD",
  "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS", "BT", "BV", "BW", "BY", "BZ", "CA",
  "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN", "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE",
  "DJ", "DK", "DM", "DO", "DZ", "EC", "EE", "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR", "GA",
  "GB", "GD", "GE", "GF", "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY", "HK",
  "HM", "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT", "JE", "JM", "JO", "JP",
  "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC", "LI", "LK", "LR", "LS", "LT",
  "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK", "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS",
  "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA", "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ",
  "OM", "PA", "PE", "PF", "PG", "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS",
  "RU", "RW", "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS", "ST",
  "SV", "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO", "TR", "TT", "TV", "TW",
  "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI", "VN", "VU", "WF", "WS", "YE", "YT", "ZA",
  "ZM", "ZW",
] as const;

/** The four built-in roles, then `CUSTOM`: a member holding a workspace-defined role (BR-TEN-035). */
export const workspaceRoles = ["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"] as const;
export type WorkspaceRole = (typeof workspaceRoles)[number];
export const builtInRoles = ["OWNER", "ADMIN", "MANAGER", "REP"] as const;
export type BuiltInRole = (typeof builtInRoles)[number];

const currencySet: ReadonlySet<string> = new Set(workspaceCurrencies);
const regionSet: ReadonlySet<string> = new Set(phoneRegions);
let zones: ReadonlySet<string> | undefined;

export const isWorkspaceCurrency = (value: string) => currencySet.has(value);
export const isPhoneRegion = (value: string) => regionSet.has(value);
/** Canonical IANA names known to this runtime's Intl data, plus UTC. Aliases and other casing are rejected. */
export function isTimeZone(value: string) {
  zones ??= new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);
  return zones.has(value);
}

const name = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine(
    (value) => Array.from(value).length <= 200 && !/[\p{Cc}\p{Cs}]/u.test(value),
    "Use up to 200 characters without control characters.",
  );
const currency = z.string().refine(isWorkspaceCurrency, "Choose a supported currency.");
const timezone = z.string().max(64).refine(isTimeZone, "Choose a valid time zone.");
const region = z.string().refine(isPhoneRegion, "Choose a valid country.").nullable();

export const createWorkspaceInput = z.strictObject({
  name,
  currency,
  timezone,
  defaultPhoneRegion: region.optional(),
});
export type CreateWorkspaceInput = z.infer<typeof createWorkspaceInput>;

export const updateWorkspaceInput = z
  .strictObject({
    expectedVersion: z.number().int().min(1).max(2147483647),
    name: name.optional(),
    currency: currency.optional(),
    timezone: timezone.optional(),
    defaultPhoneRegion: region.optional(),
  })
  .refine((input) => Object.keys(input).length > 1, { message: "Change at least one setting.", path: ["body"] });
export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceInput>;

/** `setWorkspaceMfaPolicy`: whether every member needs two-step sign-in (BR-IDN-011). */
export const workspaceMfaPolicyInput = z.strictObject({ requireMfa: z.boolean("Choose on or off.") });
export type WorkspaceMfaPolicyInput = z.infer<typeof workspaceMfaPolicyInput>;

/** `Idempotency-Key` header: 1–64 characters from `[A-Za-z0-9_-]`. */
export const idempotencyKey = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

export const membershipStatuses = ["ACTIVE", "DEACTIVATED"] as const;
export type MembershipStatus = (typeof membershipStatuses)[number];

/** `updateMembership`: exactly one change, role or deactivation, per request (one audit entry per change). */
export const updateMembershipInput = z
  .strictObject({
    expectedVersion: z.number().int().min(1).max(2147483647),
    role: z.enum(workspaceRoles).optional(),
    /** The custom role to hold; given exactly when `role` is `CUSTOM`. */
    customRoleId: z.string().uuid("Choose a role.").optional(),
    status: z.literal("DEACTIVATED").optional(),
  })
  .refine((input) => (input.role === undefined) !== (input.status === undefined), {
    message: "Change either the role or the status.",
    path: ["body"],
  })
  .refine((input) => (input.role === "CUSTOM") === (input.customRoleId !== undefined), {
    message: "Choose a custom role.",
    path: ["customRoleId"],
  });
export type UpdateMembershipInput = z.infer<typeof updateMembershipInput>;

/** `listMemberships` query string. Values arrive as strings. */
export const listMembershipsQuery = z.strictObject({
  status: z.enum(membershipStatuses).optional(),
  cursor: z.string().min(1).max(512).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListMembershipsQuery = z.infer<typeof listMembershipsQuery>;

const limit = z
  .string()
  .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
  .transform(Number)
  .refine((value) => value <= 100, "Use a whole number from 1 to 100.");

const auditId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Use a valid ID.")
  .transform((value) => value.toLowerCase());
const auditDay = z.string().refine(isCalendarDay, "Enter a date.");

/** `listAuditEntries` query string. Days are whole days in the workspace time zone, both included. */
export const listAuditQuery = z
  .strictObject({
    entityType: z
      .string()
      .max(50)
      .regex(/^[a-z]+(-[a-z]+)*$/, "Use a kind of record.")
      .optional(),
    entityId: auditId.optional(),
    actorMembershipId: auditId.optional(),
    from: auditDay.optional(),
    to: auditDay.optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: limit.optional(),
  })
  .superRefine(({ entityType, entityId, from, to }, ctx) => {
    if (entityId && !entityType) ctx.addIssue({ code: "custom", message: "Name the kind of record too.", path: ["entityType"] });
    if (from && to && from > to) ctx.addIssue({ code: "custom", message: "Choose an end date on or after the start date.", path: ["to"] });
  });
export type ListAuditQuery = z.infer<typeof listAuditQuery>;

/** Invitations grant Admin, Manager or Rep, never Owner (BR-TEN-012). */
export const invitationRoles = ["ADMIN", "MANAGER", "REP"] as const;
export type InvitationRole = (typeof invitationRoles)[number];

/** `createInvitation`: the address is normalized exactly like a registration email (BR-TEN-013, users.normalized_email). */
export const createInvitationInput = z.strictObject({
  email: registration.shape.email,
  role: z.enum(invitationRoles, { error: "Choose Admin, Manager or Rep." }),
});
export type CreateInvitationInput = z.infer<typeof createInvitationInput>;

/** `listInvitations` query string. */
export const listInvitationsQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: limit.optional(),
});
export type ListInvitationsQuery = z.infer<typeof listInvitationsQuery>;

/** `previewInvitation` and `acceptInvitation`: the 256-bit link secret, base64url (43 characters). */
export const invitationTokenInput = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) });

/** `joinInvitation`: a new account for the invited address. The address comes from the invitation, never the request. */
export const joinInvitationInput = invitationTokenInput.extend({
  name: registration.shape.name,
  password: registration.shape.password,
});
export type JoinInvitationInput = z.infer<typeof joinInvitationInput>;

/** `createTeam` and `renameTeam`: same name rule as workspaces (BR-TEN-021). */
export const teamNameInput = z.strictObject({ name });
export type TeamNameInput = z.infer<typeof teamNameInput>;

/** A department's name (BR-TEN-034): 1–60 code points after trimming, no control characters. */
export const departmentName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine(
    (value) => Array.from(value).length <= 60 && !/[\p{Cc}\p{Cs}]/u.test(value),
    "Use up to 60 characters without control characters.",
  );
const departmentTeams = z
  .array(z.string().uuid("Choose a team."))
  .max(200)
  .refine((ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length, "Choose each team once.");

/** `createDepartment`. */
export const createDepartmentInput = z.strictObject({
  name: departmentName,
  headMembershipId: z.string().uuid("Choose a member.").nullable().optional(),
  teamIds: departmentTeams.optional(),
});
export type CreateDepartmentInput = z.infer<typeof createDepartmentInput>;

/** `updateDepartment`: `teamIds` is the whole set. */
export const updateDepartmentInput = z.strictObject({
  expectedVersion: z.number().int().min(1).max(2147483647),
  name: departmentName.optional(),
  headMembershipId: z.string().uuid("Choose a member.").nullable().optional(),
  teamIds: departmentTeams.optional(),
});
export type UpdateDepartmentInput = z.infer<typeof updateDepartmentInput>;

/** `putTeamMember`. */
export const teamMemberInput = z.strictObject({ isManager: z.boolean() });
export type TeamMemberInput = z.infer<typeof teamMemberInput>;

/**
 * `requestErasure`: the Owner re-enters their password and types the workspace name. The name is compared with the
 * stored one after trimming, case and all.
 */
export const requestErasureInput = z.strictObject({
  password: z.string().min(1, "Enter your password.").max(128),
  confirmName: z.string().trim().min(1, "Type the workspace name.").max(200),
});
export type RequestErasureInput = z.infer<typeof requestErasureInput>;

/** What a bulk reassignment can move, in the order it moves them (BR-TEN-031). */
export const reassignEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL", "TASK"] as const;
export type ReassignEntity = (typeof reassignEntities)[number];
export const reassignmentStatuses = ["QUEUED", "RUNNING", "COMPLETED", "CANCELLED", "FAILED"] as const;
export type ReassignmentStatus = (typeof reassignmentStatuses)[number];

const memberId = z.string().uuid("Choose a member.");

/** `previewReassignment`: counts of what each entity would move, nothing changed. */
export const previewReassignmentInput = z.strictObject({ sourceMembershipId: memberId, openOnly: z.boolean().optional() });
export type PreviewReassignmentInput = z.infer<typeof previewReassignmentInput>;

/** `createReassignment` (BR-TEN-031). */
export const createReassignmentInput = z.strictObject({
  sourceMembershipId: memberId,
  targetMembershipId: memberId,
  entities: z
    .array(z.enum(reassignEntities))
    .min(1, "Choose what to move.")
    .max(reassignEntities.length)
    .refine((values) => new Set(values).size === values.length, "Choose each kind of record once."),
  openOnly: z.boolean(),
});
export type CreateReassignmentInput = z.infer<typeof createReassignmentInput>;

export const reassignmentVersionInput = z.strictObject({ expectedVersion: z.number().int().min(1).max(2147483647) });
export type ReassignmentVersionInput = z.infer<typeof reassignmentVersionInput>;

export const listReassignmentsQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListReassignmentsQuery = z.infer<typeof listReassignmentsQuery>;

/** Scopes of a record permission in a custom role (BR-TEN-034, BR-TEN-035). */
export const grantScopes = ["OWN", "TEAM", "DEPARTMENT", "ALL"] as const;
export type GrantScope = (typeof grantScopes)[number];

/**
 * The permissions a custom role may grant, an allow-list (BR-TEN-035): everything else, such as member, team, workspace,
 * integration, audit and customization management, is never grantable. `scoped` permissions take a scope.
 */
export const grantablePermissions = [
  { permission: "companies.read", scoped: true },
  { permission: "companies.create", scoped: false },
  { permission: "companies.update", scoped: true },
  { permission: "companies.reassign", scoped: true },
  { permission: "companies.archive", scoped: true },
  { permission: "companies.merge", scoped: true },
  { permission: "contacts.read", scoped: true },
  { permission: "contacts.create", scoped: false },
  { permission: "contacts.update", scoped: true },
  { permission: "contacts.reassign", scoped: true },
  { permission: "contacts.archive", scoped: true },
  { permission: "contacts.merge", scoped: true },
  { permission: "leads.read", scoped: true },
  { permission: "leads.create", scoped: false },
  { permission: "leads.update", scoped: true },
  { permission: "leads.assign", scoped: true },
  { permission: "leads.archive", scoped: true },
  { permission: "leads.convert", scoped: true },
  { permission: "deals.read", scoped: true },
  { permission: "deals.create", scoped: false },
  { permission: "deals.update", scoped: true },
  { permission: "deals.reassign", scoped: true },
  { permission: "deals.archive", scoped: true },
  { permission: "activities.read", scoped: true },
  { permission: "activities.log", scoped: true },
  { permission: "activities.update", scoped: true },
  { permission: "activities.archive", scoped: true },
  { permission: "tasks.read", scoped: true },
  { permission: "tasks.create", scoped: false },
  { permission: "tasks.update", scoped: true },
  { permission: "pipelines.read", scoped: false },
  { permission: "members.read", scoped: false },
  { permission: "teams.read", scoped: false },
  { permission: "workspace.settings.read", scoped: false },
  { permission: "tags.manage", scoped: false },
  { permission: "views.share", scoped: false },
  { permission: "data.import", scoped: false },
  { permission: "data.export", scoped: false },
  { permission: "records.share", scoped: false },
  { permission: "conversations.read", scoped: false },
  { permission: "conversations.reply", scoped: false },
  { permission: "mailbox.connect", scoped: false },
  { permission: "templates.manage", scoped: false },
  { permission: "consent.write", scoped: false },
  { permission: "segments.read", scoped: false },
  { permission: "meetings.read", scoped: false },
  { permission: "meetings.write", scoped: false },
  { permission: "tickets.read", scoped: false },
  { permission: "tickets.write", scoped: false },
  { permission: "booking-pages.manage", scoped: false },
] as const;
export type GrantablePermission = (typeof grantablePermissions)[number]["permission"];
const scopedPermissions: ReadonlySet<string> = new Set(grantablePermissions.filter((p) => p.scoped).map((p) => p.permission));
const grantableSet: ReadonlySet<string> = new Set(grantablePermissions.map((p) => p.permission));
export const isGrantable = (permission: string) => grantableSet.has(permission);
export const isScopedPermission = (permission: string) => scopedPermissions.has(permission);

/** A custom role's name (BR-TEN-035): 1–40 code points after trimming, no control characters, not a built-in name. */
export const customRoleName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine((value) => Array.from(value).length <= 40 && !/[\p{Cc}\p{Cs}]/u.test(value), "Use up to 40 characters without control characters.")
  .refine((value) => !["owner", "admin", "manager", "rep"].includes(value.toLowerCase()), "Choose a name other than a built-in role.");

const customRoleDescription = z
  .string()
  .trim()
  .refine((value) => Array.from(value).length <= 200 && !/[\p{Cc}\p{Cs}]/u.test(value), "Use up to 200 characters without control characters.");

/**
 * One grant. The permission's shape is checked here; whether it is grantable is the server's 400 `GRANT_NOT_ALLOWED`,
 * which names it. A record permission needs a scope, any other none.
 */
const grant = z
  .strictObject({
    permission: z.string().regex(/^[a-z]+(-[a-z]+)*([.][a-z]+)+$/, "Choose a permission.").max(60),
    scope: z.enum(grantScopes).nullable(),
  })
  .refine((g) => !isGrantable(g.permission) || isScopedPermission(g.permission) === (g.scope !== null), {
    message: "Choose a scope for record permissions only.",
    path: ["scope"],
  });

const grants = z
  .array(grant)
  .min(1, "Choose at least one permission.")
  .max(100)
  .refine((list) => new Set(list.map((g) => g.permission)).size === list.length, "Choose each permission once.");

/** `createRole`. */
export const createRoleInput = z.strictObject({
  name: customRoleName,
  description: customRoleDescription.nullable().optional(),
  grants,
});
export type CreateRoleInput = z.infer<typeof createRoleInput>;

/** `updateRole`: `grants` is the whole set. */
export const updateRoleInput = z
  .strictObject({
    expectedVersion: z.number().int().min(1).max(2147483647),
    name: customRoleName.optional(),
    description: customRoleDescription.nullable().optional(),
    grants: grants.optional(),
  })
  .refine((input) => Object.keys(input).length > 1, { message: "Change at least one field.", path: ["body"] });
export type UpdateRoleInput = z.infer<typeof updateRoleInput>;

/** The record kinds a share may open, as they appear in a share's path (BR-TEN-037). */
export const shareEntityPaths = { lead: "LEAD", contact: "CONTACT", company: "COMPANY", deal: "DEAL" } as const;
export type ShareEntityPath = keyof typeof shareEntityPaths;
export const shareAccesses = ["READ", "EDIT"] as const;

/** `shareRecord`: one member or one team, with read or edit access. Sharing again with the same grantee changes access. */
export const shareRecordInput = z.strictObject({
  granteeType: z.enum(["MEMBER", "TEAM"], { error: "Choose a member or a team." }),
  granteeId: z.string().uuid("Choose a member or a team."),
  access: z.enum(shareAccesses, { error: "Choose read or edit." }),
});
export type ShareRecordInput = z.infer<typeof shareRecordInput>;