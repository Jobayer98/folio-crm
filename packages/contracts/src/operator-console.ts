import { z } from "zod";
import { accessHours, accessLimits, accessScopes, accessStates, supportCategories, supportText } from "./support.js";
import { registration, validPassword } from "./auth.js";
import { MAX_ADDONS, MAX_SEATS, UNLIMITED, couponCodePattern } from "./billing.js";

/** Every permission of the operator console, by area. A `manage` permission needs its area's `view`. */
export const operatorPermissions = [
  "businesses.view", "businesses.manage", "businesses.suspend",
  "users.view", "users.manage",
  "plans.view", "plans.manage", "plans.publish",
  "subscriptions.view", "subscriptions.manage",
  "billing.view", "billing.refund",
  "coupons.view", "coupons.manage",
  "features.view", "features.manage",
  "integrations.view", "integrations.manage",
  "content.view", "content.manage",
  "operations.view", "operations.manage",
  "support.view", "support.manage", "support.access",
  "admins.view", "admins.manage",
  "audit.view",
  "settings.view", "settings.manage", "settings.security",
] as const;
export type OperatorPermission = (typeof operatorPermissions)[number];

export const operatorPassword = z
  .string()
  .refine(validPassword, "Use 12 to 128 characters.")
  .refine((value) => /\p{Lu}/u.test(value) && /\p{Ll}/u.test(value) && /\p{Nd}/u.test(value), "Use an upper-case letter, a lower-case letter and a digit.");

/** Sign-in checks only that a password could exist, so that the answer says nothing about the rules. */
export const operatorLogin = z.strictObject({ email: registration.shape.email, password: z.string().min(1).max(256) });
export const operatorCode = z.strictObject({ code: z.string().regex(/^[0-9]{6}$/, "Enter the six digits.") });
export const operatorForgot = z.strictObject({ email: registration.shape.email });
export const operatorNewPassword = z.strictObject({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, "The link is incomplete."), password: operatorPassword });

const line = (max: number, empty: string) =>
  z.string().trim().min(1, empty).max(max, `Use up to ${max} characters.`).refine((value) => !/[\p{Cc}\p{Cs}]/u.test(value), "Leave out control characters.");
export const operatorProfile = z.strictObject({
  version: z.int().min(1),
  name: line(80, "Enter your name."),
  jobTitle: line(80, "Enter a job title, or leave it out.").nullable(),
});
export type OperatorProfile = z.output<typeof operatorProfile>;
export const operatorPasswordChange = z.strictObject({ currentPassword: z.string().min(1, "Enter your current password.").max(256), password: operatorPassword });

/** Which notices an operator also gets by email, and what applies until they choose. */
export const operatorPreferences = z.strictObject({ incidents: z.boolean(), disputes: z.boolean(), accessDecisions: z.boolean(), weeklySummary: z.boolean() });
export type OperatorPreferences = z.output<typeof operatorPreferences>;
export const defaultPreferences: OperatorPreferences = { incidents: true, disputes: true, accessDecisions: true, weeklySummary: false };

/** A list can be paged through, and exported, up to this many rows. */
export const operatorListLimit = 10_000;
const number = (max: number) => z.string().regex(/^[0-9]{1,5}$/).transform(Number).pipe(z.number().min(1).max(max));
const pages = { page: number(operatorListLimit).default(1), limit: number(100).default(25) };
/** One value or several joined by commas. */
const several = <T extends z.ZodType<unknown, string>>(value: T) => z.string().max(2000).transform((text) => text.split(",")).pipe(z.array(value).min(1).max(50)).optional();
const searchText = line(100, "Enter what to search for.").optional();

const day = z.iso.date("Use a date like 2026-01-31.");
/** Whole days in UTC, both included. */
const days = { from: day.optional(), to: day.optional() };
const inOrder = (q: { from?: string | undefined; to?: string | undefined }) => !q.from || !q.to || q.from <= q.to;
const order = { path: ["to"], message: "Choose an end after the start." };

const address = z.union([z.ipv4(), z.ipv6()]);
/** Whether a text is a whole IP address, which a search then looks for as one. */
export const isAddress = (text: string) => address.safeParse(text).success;

const auditFilters = {
  search: searchText,
  operatorId: several(z.uuid()),
  action: several(z.string().max(80).regex(/^[a-z]+(-[a-z]+)*[.][a-z]+(-[a-z]+)*$/)),
  resourceType: several(z.string().max(40).regex(/^[a-z]+(-[a-z]+)*$/)),
  result: several(z.enum(["SUCCESS", "FAILURE", "DENIED"])),
  businessId: several(z.uuid()),
  ...days,
  sort: z.enum(["time", "-time"]).default("-time"),
};
export const operatorAuditExport = z.strictObject(auditFilters).refine(inOrder, order);
export type OperatorAuditFilter = z.output<typeof operatorAuditExport>;
export const operatorAuditQuery = z.strictObject({ ...auditFilters, ...pages }).refine(inOrder, order);
export type OperatorAuditPage = z.output<typeof operatorAuditQuery>;

/** The permission to see an area. Every other permission of the area brings it. */
export const viewOf = (permission: OperatorPermission) => `${permission.split(".")[0]}.view` as OperatorPermission;
/** The same permissions with each area's `view`, once each and in the usual order. */
export const withViews = (permissions: readonly OperatorPermission[]): OperatorPermission[] => {
  const held = new Set([...permissions, ...permissions.map(viewOf)]);
  return operatorPermissions.filter((permission) => held.has(permission));
};

const version = z.int().min(1);
/** Why a sensitive action was taken; it goes into the operator log. */
const reason = z.string().trim().min(10, "Write at least 10 characters.").max(500, "Use up to 500 characters.").refine((value) => !/[\p{Cs}\0]/u.test(value), "Leave out control characters.");

export const operatorInvite = z.strictObject({ name: operatorProfile.shape.name, email: registration.shape.email, roleId: z.uuid("Choose a role.") });
export type OperatorInvite = z.output<typeof operatorInvite>;
export const operatorRoleChange = z.strictObject({ version, roleId: z.uuid("Choose a role."), reason });
export type OperatorRoleChange = z.output<typeof operatorRoleChange>;
/** Suspending, restoring, unlocking and resetting the code. */
export const operatorStateChange = z.strictObject({ version, reason });
export type OperatorStateChange = z.output<typeof operatorStateChange>;

const roleFields = {
  name: line(40, "Enter a name."),
  description: line(120, "Say what the role is for."),
  permissions: z.array(z.enum(operatorPermissions)).min(1, "Choose at least one permission.").max(operatorPermissions.length).transform(withViews),
};
export const operatorRoleCreate = z.strictObject(roleFields);
export type OperatorRoleCreate = z.output<typeof operatorRoleCreate>;
export const operatorRoleUpdate = z.strictObject({ version, ...roleFields });
export type OperatorRoleUpdate = z.output<typeof operatorRoleUpdate>;

const operatorFilters = {
  search: searchText,
  roleId: several(z.uuid()),
  status: several(z.enum(["INVITED", "ACTIVE", "SUSPENDED"])),
  sort: z.enum(["name", "-name", "role", "-role", "status", "-status", "active", "-active"]).default("-active"),
};
export const operatorListExport = z.strictObject(operatorFilters);
export type OperatorListFilter = z.output<typeof operatorListExport>;
export const operatorListQuery = z.strictObject({ ...operatorFilters, ...pages });
export type OperatorListPage = z.output<typeof operatorListQuery>;
export const operatorSessionsQuery = z.strictObject({ search: searchText, operatorId: several(z.uuid()), sort: z.enum(["seen", "-seen"]).default("-seen"), ...pages });
export type OperatorSessionsPage = z.output<typeof operatorSessionsQuery>;

export const operatorQueues = ["events", "jobs", "long-jobs"] as const;
/** `dead` has used all its attempts; `failed` ended before that, because repeating it could not help. */
export const operatorJobStatuses = ["pending", "running", "delayed", "failed", "dead", "completed", "cancelled"] as const;
export type OperatorJobStatus = (typeof operatorJobStatuses)[number];
export const operatorJobRef = z.strictObject({ queue: z.enum(operatorQueues), jobId: z.string().regex(/^[A-Za-z0-9._:-]{1,200}$/) });
export type OperatorJobRef = z.output<typeof operatorJobRef>;
export const operatorJobsQuery = z.strictObject({
  search: searchText,
  status: several(z.enum(operatorJobStatuses)),
  queue: several(z.enum(operatorQueues)),
  sort: z.enum(["created", "-created", "name", "-name", "attempts", "-attempts"]).default("-created"),
  ...pages,
});
export type OperatorJobsPage = z.output<typeof operatorJobsQuery>;
export const operatorJobCancel = z.strictObject({ reason });

const deliveryFilters = {
  search: searchText,
  source: several(z.string().max(50).regex(/^[a-z]+([.-][a-z]+)*$/)),
  status: several(z.enum(["RECEIVED", "PROCESSED", "REJECTED", "FAILED"])),
  ...days,
  sort: z.enum(["received", "-received"]).default("-received"),
};
export const operatorDeliveryExport = z.strictObject(deliveryFilters).refine(inOrder, order);
export type OperatorDeliveryFilter = z.output<typeof operatorDeliveryExport>;
export const operatorDeliveryQuery = z.strictObject({ ...deliveryFilters, ...pages }).refine(inOrder, order);
export type OperatorDeliveryPage = z.output<typeof operatorDeliveryQuery>;

export const operatorHealthQuery = z.strictObject({ range: z.enum(["24h", "7d", "30d"]).default("24h") });
export type OperatorHealthRange = z.output<typeof operatorHealthQuery>["range"];
export const operatorIncidentsQuery = z.strictObject({ status: z.enum(["open", "resolved"]).optional(), ...pages });
export type OperatorIncidentsPage = z.output<typeof operatorIncidentsQuery>;

export const operatorBusinessStatuses = ["ACTIVE", "SUSPENDED", "ERASING"] as const;
export type OperatorBusinessStatus = (typeof operatorBusinessStatuses)[number];
export const operatorSubscriptionStates = ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] as const;
/** BR-OPS-014: why a business is suspended. */
export const suspensionCategories = ["TERMS_VIOLATION", "PAYMENT_ABUSE", "SECURITY_INCIDENT", "OWNER_REQUEST", "OTHER"] as const;
export type SuspensionCategory = (typeof suspensionCategories)[number];
export const operatorBusinessSorts = [
  "name", "-name", "owner", "-owner", "plan", "-plan", "members", "-members", "status", "-status", "subscription", "-subscription", "registered", "-registered", "activity", "-activity",
] as const;
const businessFilters = {
  search: searchText,
  plan: several(z.string().regex(/^[a-z][a-z0-9-]{0,39}$/)),
  status: several(z.enum(operatorBusinessStatuses)),
  subscription: several(z.enum(operatorSubscriptionStates)),
  ...days,
  sort: z.enum(operatorBusinessSorts).default("-registered"),
};
export const operatorBusinessExport = z.strictObject(businessFilters).refine(inOrder, order);
export type OperatorBusinessFilter = z.output<typeof operatorBusinessExport>;
export const operatorBusinessQuery = z.strictObject({ ...businessFilters, ...pages }).refine(inOrder, order);
export type OperatorBusinessPage = z.output<typeof operatorBusinessQuery>;
export const operatorBusinessMembersQuery = z.strictObject({
  search: searchText,
  role: several(z.enum(["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"])),
  status: several(z.enum(["ACTIVE", "DEACTIVATED"])),
  sort: z.enum(["name", "-name", "role", "-role", "joined", "-joined"]).default("role"),
  ...pages,
});
export type OperatorBusinessMembersPage = z.output<typeof operatorBusinessMembersQuery>;
export const operatorPageQuery = z.strictObject(pages);
export type OperatorPage = z.output<typeof operatorPageQuery>;
export const operatorBusinessActivityQuery = z.strictObject({ action: auditFilters.action, ...pages });
export type OperatorBusinessActivityPage = z.output<typeof operatorBusinessActivityQuery>;
/** The typed name is compared as it is: a name never begins or ends with a space. */
export const operatorBusinessSuspend = z.strictObject({
  version,
  category: z.enum(suspensionCategories, "Choose a category."),
  reason,
  confirmName: z.string().min(1, "Type the name of the business.").max(200, "Use up to 200 characters."),
});
export type OperatorBusinessSuspend = z.output<typeof operatorBusinessSuspend>;
export const operatorBusinessReactivate = z.strictObject({ version, reason });
export type OperatorBusinessReactivate = z.output<typeof operatorBusinessReactivate>;

/** Disabled comes before locked, and both before an email that is not verified. */
export const operatorUserStatuses = ["ACTIVE", "PENDING", "DISABLED", "LOCKED"] as const;
export type OperatorUserStatus = (typeof operatorUserStatuses)[number];
export const operatorUserSorts = ["name", "-name", "status", "-status", "verified", "-verified", "businesses", "-businesses", "registered", "-registered", "active", "-active"] as const;
const userFilters = {
  search: searchText,
  status: several(z.enum(operatorUserStatuses)),
  verified: several(z.enum(["yes", "no"])),
  businesses: several(z.enum(["none", "one", "several"])),
  ...days,
  sort: z.enum(operatorUserSorts).default("-active"),
};
export const operatorUserExport = z.strictObject(userFilters).refine(inOrder, order);
export type OperatorUserFilter = z.output<typeof operatorUserExport>;
export const operatorUserQuery = z.strictObject({ ...userFilters, ...pages }).refine(inOrder, order);
export type OperatorUserPage = z.output<typeof operatorUserQuery>;
/** Disabling, enabling, unlocking and ending all sessions. */
export const operatorUserChange = z.strictObject({ reason });

/** The days the overview is about, in UTC and both included. Without them, the last 30 days; an end to come is today. */
export const operatorOverviewQuery = z
  .strictObject({ from: day.refine((value) => value >= "2000-01-01", "Choose a day from 2000 on.").optional(), to: day.refine((value) => value >= "2000-01-01", "Choose a day from 2000 on.").optional() })
  .refine(inOrder, order);
export type OperatorOverviewRange = z.output<typeof operatorOverviewQuery>;
export const operatorSearchQuery = z.strictObject({ search: line(100, "Enter what to search for.").refine((value) => value.length >= 2, "Enter at least 2 characters.") });
/** One notice, or every one up to the newest the operator has seen: a notice that arrives meanwhile stays unread. */
export const operatorNoticesRead = z
  .strictObject({ id: z.uuid().optional(), until: z.iso.datetime().optional() })
  .refine(({ id, until }) => (id === undefined) !== (until === undefined), { path: ["id"], message: "Name one notice, or the time of the newest one seen." });
export type OperatorNoticesRead = z.output<typeof operatorNoticesRead>;

const planCode = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/);
export const operatorPlanCode = planCode;
export const operatorPlanStatuses = ["ACTIVE", "DRAFT", "ARCHIVED"] as const;
export type OperatorPlanStatus = (typeof operatorPlanStatuses)[number];
/** The parts of Folio a plan can include. */
export const operatorPlanModules = [
  "contacts", "leads", "deals", "activities", "reports", "customization", "imports", "files", "conversations", "lead_capture", "automation", "sales_operations", "api",
  "calendar", "marketing", "whatsapp", "support", "assistant", "sites",
] as const;
export type OperatorPlanModule = (typeof operatorPlanModules)[number];

const upTo = (max: number, text: string) => z.int("Use a whole number.").min(0, "Use 0 or more.").max(max, text);
const countOrUnlimited = z.union([z.literal(UNLIMITED), upTo(1_000_000_000, "Use up to 1,000,000,000, or unlimited.")], "Use a whole number up to 1,000,000,000, or unlimited.");
/** 0 means the same as leaving a limit out: not included. */
const planEntitlements = z.strictObject({
  seats: upTo(MAX_SEATS, "Use up to 100,000."),
  storage_bytes: upTo(100 * 1024 ** 4, "Use up to 100 TB."),
  campaign_emails_month: countOrUnlimited,
  whatsapp_conversations_month: countOrUnlimited,
  ai_credits_month: countOrUnlimited,
  sites: countOrUnlimited,
  automation_rules: countOrUnlimited,
  automation_runs_hour: upTo(1_000_000, "Use up to 1,000,000."),
  // The database keeps every run for at least 30 days.
  automation_history_days: upTo(3650, "Use up to 3,650 days.").refine((days) => days === 0 || days >= 30, "Use at least 30 days, or 0."),
  api_keys: countOrUnlimited,
}).partial();
/** For one seat, in the currency's smallest unit; null when it is not sold that way. */
const planPrice = upTo(99_999_999, "This price is too high.").nullable();

/** What an add-on can raise, and by how much at most. */
const addonLimits = {
  seats: MAX_SEATS,
  storage_bytes: 100 * 1024 ** 4,
  campaign_emails_month: 1_000_000_000,
  whatsapp_conversations_month: 1_000_000_000,
  ai_credits_month: 1_000_000_000,
  sites: 1_000_000_000,
  automation_rules: 1_000_000_000,
  automation_runs_hour: 1_000_000,
  api_keys: 1_000_000_000,
} as const;
export type OperatorPlanAddonEntitlement = keyof typeof addonLimits;
export const operatorPlanAddonEntitlements = Object.keys(addonLimits) as [OperatorPlanAddonEntitlement, ...OperatorPlanAddonEntitlement[]];
/** For the whole subscription; null when it is not sold that way. */
const addonPrice = z.int("Use a whole number.").min(1, "An add-on needs a price above 0.").max(99_999_999, "This price is too high.").nullable();
const planAddon = z
  .strictObject({
    name: line(40, "Enter a name."),
    entitlement: z.enum(operatorPlanAddonEntitlements, "Choose what it adds."),
    amount: z.int("Use a whole number.").min(1, "Add at least 1."),
    monthlyMinor: addonPrice,
    yearlyMinor: addonPrice,
  })
  .refine(({ entitlement, amount }) => amount <= addonLimits[entitlement], { path: ["amount"], message: "This is too much for one add-on." });
const planAddons = z
  .array(planAddon)
  .max(MAX_ADDONS, `A plan can have up to ${MAX_ADDONS} add-ons.`)
  .superRefine((addons, context) => {
    const seen = new Set<string>();
    addons.forEach(({ name }, index) => {
      if (seen.has(name.toLowerCase())) context.addIssue({ code: "custom", path: [index, "name"], message: "Another add-on has this name." });
      seen.add(name.toLowerCase());
    });
  });

const planContents = {
  monthlyMinor: planPrice,
  yearlyMinor: planPrice,
  trialDays: upTo(90, "Use up to 90 days."),
  modules: z.array(z.enum(operatorPlanModules)).max(operatorPlanModules.length).refine((keys) => new Set(keys).size === keys.length, "Name each module once."),
  entitlements: planEntitlements,
  addons: planAddons.default([]),
};
/** What publishing would check, without the texts: the editor asks while someone is still writing them. */
export const operatorPlanCheck = z.strictObject(planContents);
export type OperatorPlanContents = z.output<typeof operatorPlanCheck>;
const planFields = {
  name: line(40, "Enter a name."),
  description: line(160, "Say who the plan is for."),
  note: line(120, "Say what changes and why."),
  ...planContents,
};
export const operatorPlanCreate = z.strictObject(planFields);
export type OperatorPlanFields = z.output<typeof operatorPlanCreate>;
export const operatorPlanSave = z.strictObject({ version, ...planFields });
export type OperatorPlanSave = z.output<typeof operatorPlanSave>;
export const operatorPlanDiscard = z.strictObject({ version });
/** The typed name is compared with the draft's. */
export const operatorPlanPublish = z.strictObject({ version, confirmName: z.string().min(1, "Type the name of the plan.").max(60, "Use up to 60 characters.") });
export type OperatorPlanPublish = z.output<typeof operatorPlanPublish>;
export const operatorPlanArchive = z.strictObject({ version, reason });
export type OperatorPlanArchive = z.output<typeof operatorPlanArchive>;

export const operatorPlanSorts = ["name", "-name", "status", "-status", "version", "-version", "monthly", "-monthly", "yearly", "-yearly", "trial", "-trial", "subscribers", "-subscribers", "updated", "-updated"] as const;
const planFilters = { search: searchText, status: several(z.enum(operatorPlanStatuses)), sort: z.enum(operatorPlanSorts).default("monthly") };
export const operatorPlanExport = z.strictObject(planFilters);
export type OperatorPlanFilter = z.output<typeof operatorPlanExport>;
export const operatorPlanQuery = z.strictObject({ ...planFilters, ...pages });
export type OperatorPlanPage = z.output<typeof operatorPlanQuery>;
export const operatorPlanComparison = z.strictObject({ drafts: z.enum(["true", "false"]).default("false") });
export const operatorPlanSubscribersQuery = z.strictObject({
  search: searchText,
  number: several(z.string().regex(/^[1-9][0-9]{0,5}$/)),
  state: several(z.enum(["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED"])),
  sort: z.enum(["name", "-name", "number", "-number"]).default("name"),
  ...pages,
});
export type OperatorPlanSubscribersPage = z.output<typeof operatorPlanSubscribersQuery>;

export const operatorCouponStatuses = ["ACTIVE", "SCHEDULED", "EXHAUSTED", "EXPIRED", "DISABLED"] as const;
export type OperatorCouponStatus = (typeof operatorCouponStatuses)[number];
/** A share of each invoice, or an amount off it. */
export const operatorCouponKinds = ["PERCENT", "AMOUNT"] as const;
/** The first invoice, the invoices of some months, or every invoice. */
export const operatorCouponDurations = ["ONCE", "MONTHS", "FOREVER"] as const;
const couponFields = z.strictObject({
  code: z.string().regex(couponCodePattern, "Use 4 to 20 capital letters and digits."),
  name: line(60, "Enter a name."),
  kind: z.enum(operatorCouponKinds, "Choose a type."),
  percent: z.int("Use a whole number.").min(1, "Use 1 to 100 percent.").max(100, "Use 1 to 100 percent.").nullable(),
  /** In the smallest unit of the currency in which plans are sold. */
  amountMinor: z.int("Use a whole number.").min(1, "Enter an amount above 0.").max(99_999_999, "This amount is too high.").nullable(),
  duration: z.enum(operatorCouponDurations, "Choose what it applies to."),
  months: z.int("Use a whole number.").min(1, "Use 1 to 36 months.").max(36, "Use 1 to 36 months.").nullable(),
  // Whole days in UTC, both included.
  validFrom: day,
  validUntil: day,
  /** How many businesses can use it; null: any number. */
  maxUses: z.int("Use a whole number.").min(1, "Use at least 1, or leave it out.").max(1_000_000, "Use up to 1,000,000.").nullable(),
  planCodes: z.array(planCode).min(1, "Choose at least one plan.").max(100).refine((codes) => new Set(codes).size === codes.length, "Name each plan once."),
});
type CouponFields = z.output<typeof couponFields>;
/** What each field says about the others. */
function couponRules(coupon: Pick<CouponFields, "kind" | "percent" | "amountMinor" | "duration" | "months" | "validFrom" | "validUntil">, context: z.RefinementCtx) {
  const wrong = (field: string, message: string) => context.addIssue({ code: "custom", path: [field], message });
  const { kind, percent, amountMinor, duration, months, validFrom, validUntil } = coupon;
  if (kind === "PERCENT" && percent === null) wrong("percent", "Enter the percentage.");
  if (kind === "PERCENT" && amountMinor !== null) wrong("amountMinor", "A percentage has no amount.");
  if (kind === "AMOUNT" && amountMinor === null) wrong("amountMinor", "Enter the amount.");
  if (kind === "AMOUNT" && percent !== null) wrong("percent", "A fixed amount has no percentage.");
  if (duration === "MONTHS" && months === null) wrong("months", "Enter the number of months.");
  if (duration !== "MONTHS" && months !== null) wrong("months", "Only a number of months has one.");
  if (validUntil < validFrom) wrong("validUntil", "Choose an end after the start.");
}
export const operatorCouponCreate = couponFields.superRefine(couponRules);
export type OperatorCouponFields = z.output<typeof operatorCouponCreate>;
export const operatorCouponUpdate = z.strictObject({ version, ...couponFields.shape }).superRefine(couponRules);
export type OperatorCouponUpdate = z.output<typeof operatorCouponUpdate>;
export const operatorCouponEnabled = z.strictObject({ version, enabled: z.boolean() });
export type OperatorCouponEnabled = z.output<typeof operatorCouponEnabled>;

export const operatorCouponSorts = ["code", "-code", "discount", "-discount", "until", "-until", "used", "-used", "status", "-status", "created", "-created"] as const;
const couponFilters = { search: searchText, status: several(z.enum(operatorCouponStatuses)), kind: several(z.enum(operatorCouponKinds)), sort: z.enum(operatorCouponSorts).default("-created") };
export const operatorCouponExport = z.strictObject(couponFilters);
export type OperatorCouponFilter = z.output<typeof operatorCouponExport>;
export const operatorCouponQuery = z.strictObject({ ...couponFilters, ...pages });
export type OperatorCouponPage = z.output<typeof operatorCouponQuery>;
export const operatorCouponRedemptionsQuery = z.strictObject({ search: searchText, sort: z.enum(["redeemed", "-redeemed", "name", "-name"]).default("-redeemed"), ...pages });
export type OperatorCouponRedemptionsPage = z.output<typeof operatorCouponRedemptionsQuery>;

/** As staff read it: `ACTIVE` also while it is about to end, `PAST_DUE` for as long as Stripe still has it. */
export const operatorSubscriptionStatuses = ["TRIALING", "ACTIVE", "PAST_DUE", "PAUSED", "CANCELED", "EXPIRED"] as const;
export type OperatorSubscriptionStatus = (typeof operatorSubscriptionStatuses)[number];
export const operatorSubscriptionSorts = ["business", "-business", "plan", "-plan", "interval", "-interval", "status", "-status", "mrr", "-mrr", "next", "-next"] as const;
const subscriptionFilters = {
  search: searchText, status: several(z.enum(operatorSubscriptionStatuses)), plan: several(planCode), interval: z.enum(["MONTH", "YEAR"]).optional(), ...days, sort: z.enum(operatorSubscriptionSorts).default("-mrr"),
};
export const operatorSubscriptionExport = z.strictObject(subscriptionFilters).refine(inOrder, order);
export type OperatorSubscriptionFilter = z.output<typeof operatorSubscriptionExport>;
export const operatorSubscriptionQuery = z.strictObject({ ...subscriptionFilters, ...pages }).refine(inOrder, order);
export type OperatorSubscriptionPage = z.output<typeof operatorSubscriptionQuery>;
/** What an operator can do with a subscription; the server says which of them its state allows. */
export const operatorSubscriptionActions = ["CHANGE_PLAN", "REMOVE_CHANGE", "EXTEND_TRIAL", "PAUSE", "RESUME", "CANCEL_AT_END", "CANCEL_NOW", "KEEP"] as const;
export type OperatorSubscriptionAction = (typeof operatorSubscriptionActions)[number];
export const operatorCancelCategories = ["CUSTOMER_REQUEST", "NON_PAYMENT", "OTHER_PRODUCT", "OTHER"] as const;
export type OperatorCancelCategory = (typeof operatorCancelCategories)[number];
export const operatorTrialDays = [3, 7, 14] as const;

/** What the history of a subscription can say. */
export const operatorSubscriptionEventKinds = [
  "TRIAL_STARTED", "TRIAL_EXTENDED", "TRIAL_REOPENED", "TRIAL_ENDED", "STARTED", "PLAN_CHANGED", "CHANGE_PLANNED", "CHANGE_REMOVED", "PAYMENT_FAILED", "RECOVERED", "LOCKED", "PAUSED", "RESUMED", "CANCEL_PLANNED", "CANCEL_REMOVED", "CANCELED",
] as const;
export type OperatorSubscriptionEventKind = (typeof operatorSubscriptionEventKinds)[number];

const choice = { planCode, interval: z.enum(["MONTH", "YEAR"], "Choose an interval.") };
export const operatorPlanChoice = z.strictObject(choice);
export type OperatorPlanChoice = z.output<typeof operatorPlanChoice>;
/** `requestId`: a new one for each request, and the same one when it is sent again. */
export const operatorSubscriptionRequest = z.strictObject({ requestId: z.uuid() });
export type OperatorSubscriptionRequest = z.output<typeof operatorSubscriptionRequest>;
export const operatorSubscriptionReason = z.strictObject({ requestId: z.uuid(), reason });
export type OperatorSubscriptionReason = z.output<typeof operatorSubscriptionReason>;
/** `version` and `prorationAt` come from the preview, so that what was shown is what happens. */
export const operatorSubscriptionChange = z.strictObject({ requestId: z.uuid(), ...choice, version, prorationAt: z.iso.datetime().nullable(), reason });
export type OperatorSubscriptionChange = z.output<typeof operatorSubscriptionChange>;
export const operatorTrialExtension = z.strictObject({ requestId: z.uuid(), days: z.union(operatorTrialDays.map((days) => z.literal(days)), "Choose 3, 7 or 14 days."), reason });
export type OperatorTrialExtension = z.output<typeof operatorTrialExtension>;
export const operatorSubscriptionCancel = z.strictObject({ requestId: z.uuid(), when: z.enum(["NOW", "PERIOD_END"], "Choose when."), category: z.enum(operatorCancelCategories, "Choose a category."), reason });
export type OperatorSubscriptionCancel = z.output<typeof operatorSubscriptionCancel>;

/** What came in and went back: payments, invoices and refunds as Stripe reports them. */
export const operatorPaymentStatuses = ["SUCCEEDED", "PENDING", "FAILED", "PARTIALLY_REFUNDED", "REFUNDED", "DISPUTED", "DISPUTE_LOST"] as const;
export const operatorDisputeStates = ["INQUIRY", "OPEN", "WON", "LOST", "CLOSED"] as const;
export const operatorInvoiceStatuses = ["OPEN", "PAID", "VOID", "UNCOLLECTIBLE"] as const;
export const operatorRefundStates = ["UNKNOWN", "PENDING", "SUCCEEDED", "FAILED", "CANCELED"] as const;
export const operatorPaymentSorts = ["time", "-time", "amount", "-amount", "business", "-business", "status", "-status", "invoice", "-invoice"] as const;
export const operatorInvoiceSorts = ["issued", "-issued", "amount", "-amount", "business", "-business", "number", "-number", "status", "-status", "due", "-due", "paid", "-paid"] as const;
export const operatorFailedPaymentSorts = ["failed", "-failed", "amount", "-amount", "business", "-business", "attempts", "-attempts", "next", "-next"] as const;
export const operatorRefundSorts = ["time", "-time", "amount", "-amount", "business", "-business", "state", "-state"] as const;
const billingFilters = { search: searchText, businessId: z.uuid().optional() };

const paymentFilters = { ...billingFilters, ...days, status: several(z.enum(operatorPaymentStatuses)), sort: z.enum(operatorPaymentSorts).default("-time") };
export const operatorPaymentExport = z.strictObject(paymentFilters).refine(inOrder, order);
export type OperatorPaymentFilter = z.output<typeof operatorPaymentExport>;
export const operatorPaymentQuery = z.strictObject({ ...paymentFilters, ...pages }).refine(inOrder, order);
export type OperatorPaymentPage = z.output<typeof operatorPaymentQuery>;

const invoiceFilters = { ...billingFilters, ...days, status: several(z.enum(operatorInvoiceStatuses)), sort: z.enum(operatorInvoiceSorts).default("-issued") };
export const operatorInvoiceExport = z.strictObject(invoiceFilters).refine(inOrder, order);
export type OperatorInvoiceFilter = z.output<typeof operatorInvoiceExport>;
export const operatorInvoiceQuery = z.strictObject({ ...invoiceFilters, ...pages }).refine(inOrder, order);
export type OperatorInvoicePage = z.output<typeof operatorInvoiceQuery>;

const failedPaymentFilters = { ...billingFilters, sort: z.enum(operatorFailedPaymentSorts).default("-failed") };
export const operatorFailedPaymentExport = z.strictObject(failedPaymentFilters);
export type OperatorFailedPaymentFilter = z.output<typeof operatorFailedPaymentExport>;
export const operatorFailedPaymentQuery = z.strictObject({ ...failedPaymentFilters, ...pages });
export type OperatorFailedPaymentPage = z.output<typeof operatorFailedPaymentQuery>;

const refundFilters = { ...billingFilters, ...days, state: several(z.enum(operatorRefundStates)), sort: z.enum(operatorRefundSorts).default("-time") };
export const operatorRefundExport = z.strictObject(refundFilters).refine(inOrder, order);
export type OperatorRefundFilter = z.output<typeof operatorRefundExport>;
export const operatorRefundQuery = z.strictObject({ ...refundFilters, ...pages }).refine(inOrder, order);
export type OperatorRefundPage = z.output<typeof operatorRefundQuery>;

/** The smallest amount depends on the currency, so the server checks it (BR-OPS-025). */
export const operatorRefund = z.strictObject({
  requestId: z.uuid(),
  amountMinor: z.int("Enter an amount.").min(1, "Enter an amount.").max(99_999_999, "This amount is too large."),
  reason: z.string().trim().min(10, "Write at least 10 characters.").max(300, "Use up to 300 characters.").refine((value) => !/[\p{Cs}\0]/u.test(value), "Leave out control characters."),
});
export type OperatorRefundInput = z.output<typeof operatorRefund>;

/** Who can have a module: general, beta and preview are open where the plan has it; planned is hidden from everyone. */
export const operatorModuleAvailabilities = ["GENERAL", "BETA", "PREVIEW", "PLANNED"] as const;
export type OperatorModuleAvailability = (typeof operatorModuleAvailabilities)[number];
const moduleKey = z.enum(operatorPlanModules, "Choose a module.");
export const operatorModuleKey = moduleKey;
/** `version` is 0 while nobody has changed the module. */
export const operatorModuleChange = z.strictObject({ version: z.int().min(0), availability: z.enum(operatorModuleAvailabilities, "Choose an availability."), reason });
export type OperatorModuleChange = z.output<typeof operatorModuleChange>;

export const operatorFlagKeyPattern = "^[a-z][a-z0-9_]{2,39}$";
export const operatorFlagEnvironments = ["production", "staging"] as const;
export type OperatorFlagEnvironment = (typeof operatorFlagEnvironments)[number];
/** In production: on, off, or switched off everywhere. */
export const operatorFlagStates = ["ON", "OFF", "STOPPED"] as const;
export type OperatorFlagState = (typeof operatorFlagStates)[number];
export const operatorFlagSorts = ["name", "-name", "module", "-module", "state", "-state", "targets", "-targets", "updated", "-updated"] as const;
export const operatorFlagQuery = z.strictObject({
  search: searchText, module: several(moduleKey), state: several(z.enum(operatorFlagStates)), sort: z.enum(operatorFlagSorts).default("-updated"), ...pages,
});
export type OperatorFlagPage = z.output<typeof operatorFlagQuery>;
export const operatorFlagCreate = z.strictObject({
  key: z.string().trim().regex(new RegExp(operatorFlagKeyPattern), "Use 3 to 40 lower-case letters, digits and underscores, starting with a letter."),
  name: line(60, "Enter a name."),
  module: moduleKey,
  description: line(160, "Say what the flag releases."),
});
export type OperatorFlagFields = z.output<typeof operatorFlagCreate>;

const environment = z.enum(operatorFlagEnvironments, "Choose an environment.");
const rollout = z.int("Use a whole number.").min(0, "Use 0 to 100.").max(100, "Use 0 to 100.").multipleOf(5, "Use steps of 5.");
export const operatorFlagEnvironment = environment;
export const operatorFlagGlobalInput = z.strictObject({ version, enabled: z.boolean(), reason });
export const operatorFlagEnvironmentInput = operatorFlagGlobalInput;
export const operatorFlagRolloutInput = z.strictObject({ version, rollout, reason });
export const operatorFlagTargetInput = z.strictObject({ version, businessId: z.uuid("Choose a business."), included: z.boolean(), reason });
export const operatorFlagTargetRemoval = z.strictObject({ version, reason });
/** One change, to see what it would do before it is made. */
export const operatorFlagPreview = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("GLOBAL"), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("ENVIRONMENT"), environment, enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("ROLLOUT"), environment, rollout }),
  z.strictObject({ kind: z.literal("ADD_TARGET"), businessId: z.uuid("Choose a business."), included: z.boolean() }),
  z.strictObject({ kind: z.literal("REMOVE_TARGET"), businessId: z.uuid("Choose a business.") }),
]);
export type OperatorFlagPreview = z.output<typeof operatorFlagPreview>;
export const operatorFlagCheckQuery = z.strictObject({ environment: environment.default("production") });
/** Why a business has a feature, or does not. */
export const operatorFlagVerdicts = ["BUSINESS_CLOSED", "MODULE_HIDDEN", "STOPPED", "ENVIRONMENT_OFF", "EXCLUDED", "OUTSIDE_ROLLOUT", "NOT_IN_PLAN", "INCLUDED", "IN_ROLLOUT"] as const;
export type OperatorFlagVerdict = (typeof operatorFlagVerdicts)[number];

export const operatorProviderCategories = ["LEAD_SOURCE", "MAILBOX", "CALENDAR", "MESSAGING", "PAYMENTS", "EMAIL"] as const;
/** `FAILING`: the credentials in use did not pass their last test, or the service does not answer. `UNKNOWN`: not measured. */
export const operatorProviderStatuses = ["READY", "FAILING", "DISABLED", "NOT_SET_UP", "UNKNOWN"] as const;
export type OperatorProviderStatus = (typeof operatorProviderStatuses)[number];
export const operatorProviderCode = z.string().max(50).regex(/^[a-z]+(-[a-z]+)*$/);
export const operatorProviderPage = z.strictObject(pages);
export type OperatorProviderPage = z.output<typeof operatorProviderPage>;
export const operatorConnectionStatuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] as const;
export const operatorProviderConnectionQuery = z.strictObject({ search: searchText, status: several(z.enum(operatorConnectionStatuses)), ...pages });
export type OperatorProviderConnectionPage = z.output<typeof operatorProviderConnectionQuery>;

/** `version` is 0 while nobody has changed the provider. */
const providerVersion = z.int().min(0);
const visible = /^[\x21-\x7e]+$/;
const providerSecret = (empty: string) => z.string().trim().min(1, empty).min(8, "This is too short to be a secret.").max(512, "Use up to 512 characters.").regex(visible, "Leave out spaces and special characters.");
export const operatorProviderConfiguration = z.strictObject({
  version: providerVersion,
  clientId: z.string().trim().min(1, "Enter the client ID.").max(255, "Use up to 255 characters.").regex(visible, "Leave out spaces and special characters."),
  clientSecret: providerSecret("Enter the client secret."),
  reason,
});
export type OperatorProviderConfiguration = z.output<typeof operatorProviderConfiguration>;
export const operatorProviderSecret = z.strictObject({ version: providerVersion, secret: providerSecret("Enter the new secret."), reason });
export type OperatorProviderSecret = z.output<typeof operatorProviderSecret>;
export const operatorProviderSwitch = z.strictObject({ version: providerVersion, enabled: z.boolean(), reason });
export type OperatorProviderSwitch = z.output<typeof operatorProviderSwitch>;

export const operatorEmailCategories = ["ACCOUNT", "SECURITY", "INVITATIONS", "SUBSCRIPTIONS", "TASKS", "SUPPORT"] as const;
export const operatorEmailKey = z.string().max(50).regex(/^[a-z]+(-[a-z]+)*$/);
export const operatorEmailLimits = { subject: 150, body: 5000, note: 120 } as const;
const wellFormed = (value: string) => !/[\p{Cs}\0]/u.test(value);
const emailSubject = z.string().trim().max(operatorEmailLimits.subject, "Use up to 150 characters.").refine((value) => !/[\p{Cs}\p{Cc}]/u.test(value), "Use one line without control characters.");
const emailBody = z.string().trim().max(operatorEmailLimits.body, "Use up to 5,000 characters.").refine(wellFormed, "Leave out control characters.");
/** `version` is 0 while nobody has changed the email. */
const emailVersion = z.int().min(0);
/** Text as it is being typed: anything within the limits can be looked at. */
export const operatorEmailPreview = z.strictObject({ subject: emailSubject, body: emailBody });
export type OperatorEmailText = z.output<typeof operatorEmailPreview>;
export const operatorEmailDraft = z.strictObject({ version: emailVersion, subject: emailSubject.min(1, "Enter a subject."), body: emailBody.min(1, "Enter the text.") });
export type OperatorEmailDraft = z.output<typeof operatorEmailDraft>;
/** For discarding a draft and for a test: only what the caller saw. */
export const operatorEmailSeen = z.strictObject({ version: emailVersion });
export const operatorEmailPublish = z.strictObject({ version: emailVersion, note: line(operatorEmailLimits.note, "Say what changed.") });
export type OperatorEmailPublish = z.output<typeof operatorEmailPublish>;
/** Number 0 is the text in the code. */
export const operatorEmailRestore = z.strictObject({ version: emailVersion, number: z.int().min(0) });
export type OperatorEmailRestore = z.output<typeof operatorEmailRestore>;

export const operatorAnnouncementPriorities = ["INFO", "IMPORTANT", "CRITICAL"] as const;
export type OperatorAnnouncementPriority = (typeof operatorAnnouncementPriorities)[number];
export const operatorAnnouncementAudiences = ["ALL", "BUSINESSES", "PLANS"] as const;
export type OperatorAnnouncementAudience = (typeof operatorAnnouncementAudiences)[number];
export const operatorAnnouncementStatuses = ["DRAFT", "SCHEDULED", "PUBLISHED", "ARCHIVED"] as const;
export type OperatorAnnouncementStatus = (typeof operatorAnnouncementStatuses)[number];
export const operatorAnnouncementLimits = { title: 70, message: 240, targets: 200 } as const;
const moment = z.iso.datetime({ offset: true, message: "Use a date and time." }).transform((value) => new Date(value));
const audienceFields = {
  audience: z.enum(operatorAnnouncementAudiences, "Choose who sees it."),
  /** IDs of businesses or codes of plans; none for all. */
  audienceIds: z.array(z.string().min(1).max(40).toLowerCase()).max(operatorAnnouncementLimits.targets, "Choose up to 200.").refine((ids) => new Set(ids).size === ids.length, "Name each one once."),
};
const announcementFields = z.strictObject({
  title: line(operatorAnnouncementLimits.title, "Enter a title."),
  // Shown as one paragraph, so line breaks are spaces.
  message: z.string().transform((value) => value.replace(/\s+/g, " ")).pipe(line(operatorAnnouncementLimits.message, "Enter the message.")),
  priority: z.enum(operatorAnnouncementPriorities, "Choose a priority."),
  ...audienceFields,
  /** Null: as soon as it is published. */
  startsAt: moment.nullable(),
  endsAt: moment.nullable(),
});
type Audience = { audience: OperatorAnnouncementAudience; audienceIds: string[] };
function audienceRules({ audience, audienceIds }: Audience, context: z.RefinementCtx) {
  const wrong = (message: string) => context.addIssue({ code: "custom", path: ["audienceIds"], message });
  if (audience === "ALL" && audienceIds.length > 0) wrong("A message to all names no one.");
  if (audience === "BUSINESSES" && audienceIds.length === 0) wrong("Choose at least one business.");
  if (audience === "BUSINESSES" && !audienceIds.every((id) => z.uuid().safeParse(id).success)) wrong("Choose businesses from the list.");
  if (audience === "PLANS" && audienceIds.length === 0) wrong("Choose at least one plan.");
}
function announcementRules(fields: Omit<z.output<typeof announcementFields>, "title" | "message">, context: z.RefinementCtx) {
  audienceRules(fields, context);
  const { priority, startsAt, endsAt } = fields;
  if (priority === "CRITICAL" && endsAt) context.addIssue({ code: "custom", path: ["endsAt"], message: "A critical message stays until it is archived." });
  if (startsAt && endsAt && endsAt <= startsAt) context.addIssue({ code: "custom", path: ["endsAt"], message: "Choose an end after the start." });
}
export const operatorAnnouncementCreate = announcementFields.superRefine(announcementRules);
export type OperatorAnnouncementFields = z.output<typeof operatorAnnouncementCreate>;
export const operatorAnnouncementUpdate = z.strictObject({ version, ...announcementFields.shape }).superRefine(announcementRules);
export type OperatorAnnouncementUpdate = z.output<typeof operatorAnnouncementUpdate>;
export const operatorAnnouncementReach = z.strictObject(audienceFields).superRefine(audienceRules);
export type OperatorAnnouncementReach = z.output<typeof operatorAnnouncementReach>;
/** At once, or at the start it names. */
export const operatorAnnouncementTimings = ["NOW", "SCHEDULED"] as const;
export const operatorAnnouncementPublish = z.strictObject({ version, timing: z.enum(operatorAnnouncementTimings, "Choose when.") });
export type OperatorAnnouncementPublish = z.output<typeof operatorAnnouncementPublish>;
export const operatorAnnouncementArchive = z.strictObject({ version });
export const operatorAnnouncementSorts = ["title", "-title", "priority", "-priority", "status", "-status", "start", "-start", "end", "-end"] as const;
export const operatorAnnouncementQuery = z.strictObject({
  search: searchText, status: several(z.enum(operatorAnnouncementStatuses)), priority: several(z.enum(operatorAnnouncementPriorities)), sort: z.enum(operatorAnnouncementSorts).default("-start"), ...pages,
});
export type OperatorAnnouncementPage = z.output<typeof operatorAnnouncementQuery>;

export const operatorTicketStatuses = ["OPEN", "PENDING", "ON_HOLD", "SOLVED", "CLOSED"] as const;
export type OperatorTicketStatus = (typeof operatorTicketStatuses)[number];
export const operatorTicketPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type OperatorTicketPriority = (typeof operatorTicketPriorities)[number];
export const operatorTicketSorts = ["number", "-number", "subject", "-subject", "business", "-business", "priority", "-priority", "status", "-status", "assignee", "-assignee", "updated", "-updated"] as const;
export const operatorTicketQuery = z.strictObject({
  search: searchText,
  status: several(z.enum(operatorTicketStatuses)),
  priority: several(z.enum(operatorTicketPriorities)),
  category: several(z.enum(supportCategories)),
  /** IDs of operators; `none` for tickets that nobody has. */
  assignee: several(z.union([z.literal("none"), z.uuid()])),
  business: z.uuid().optional(),
  sort: z.enum(operatorTicketSorts).default("-updated"),
  ...pages,
});
export type OperatorTicketPage = z.output<typeof operatorTicketQuery>;
export const operatorTicketReply = z.strictObject({ message: supportText("Enter your reply.") });
export type OperatorTicketReply = z.output<typeof operatorTicketReply>;
export const operatorTicketNote = z.strictObject({ message: supportText("Enter the note.") });
export type OperatorTicketNote = z.output<typeof operatorTicketNote>;
/** Only what is to change. */
export const operatorTicketUpdate = z
  .strictObject({ version, status: z.enum(operatorTicketStatuses, "Choose a status.").optional(), priority: z.enum(operatorTicketPriorities, "Choose a priority.").optional(), assigneeId: z.uuid("Choose an administrator.").nullable().optional() })
  .refine(({ status, priority, assigneeId }) => status !== undefined || priority !== undefined || assigneeId !== undefined, "Say what to change.");
export type OperatorTicketUpdate = z.output<typeof operatorTicketUpdate>;

const accessScope = z.enum(accessScopes, "Choose what to open.");
/**
 * The Owner reads the reason, in the CRM and in an email. Its least length counts an emoji as one character, as the
 * database does. The scopes come once each and in the usual order.
 */
export const operatorAccessRequest = z.strictObject({
  businessId: z.uuid("Choose a business."),
  scopes: z.array(accessScope, "Choose at least one.").min(1, "Choose at least one.").max(accessScopes.length).refine((chosen) => new Set(chosen).size === chosen.length, "Name each only once.").transform((chosen) => accessScopes.filter((scope) => chosen.includes(scope))),
  hours: z.literal([...accessHours], "Choose 1, 4 or 24 hours."),
  reason: z
    .string("Say why you need access.")
    .transform((value) => value.replace(/\r\n?/g, "\n").replace(/\t/g, " ").trim())
    .pipe(z.string().refine((value) => Array.from(value).length >= accessLimits.reasonMin, "Write at least 15 characters.").max(accessLimits.reason, "Use up to 400 characters.").refine((value) => !/(?!\n)[\p{Cc}\p{Cs}]/u.test(value), "Leave out control characters.")),
  ticketId: z.uuid("Choose a ticket.").optional(),
});
export type OperatorAccessRequest = z.output<typeof operatorAccessRequest>;
export const operatorAccessView = z.strictObject({ scope: accessScope });
export const operatorAccessSorts = ["number", "-number", "business", "-business", "requester", "-requester", "ends", "-ends"] as const;
export const operatorAccessQuery = z.strictObject({ search: searchText, state: several(z.enum(accessStates)), business: z.uuid().optional(), sort: z.enum(operatorAccessSorts).default("-number"), ...pages });
export type OperatorAccessPage = z.output<typeof operatorAccessQuery>;
