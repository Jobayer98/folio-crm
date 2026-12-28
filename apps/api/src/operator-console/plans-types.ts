import { MAX_ADDONS } from "@folio/contracts/billing";
import { operatorPlanAddonEntitlements, operatorPlanModules, type OperatorPlanAddonEntitlement, type OperatorPlanModule } from "@folio/contracts/operator-console";
import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from "@nestjs/swagger";
import { entitlementFacts } from "../billing/public.js";

const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const number = { type: "integer", minimum: 1 } as const;
const price = { type: "integer", minimum: 0, nullable: true } as const;
const statuses = ["ACTIVE", "DRAFT", "ARCHIVED"] as const;
const states = ["DRAFT", "PUBLISHED", "SUPERSEDED"] as const;
const modules = { type: String, enum: [...operatorPlanModules] };
const entitlementKeys = entitlementFacts.map(({ key }) => key);
type EntitlementKey = (typeof entitlementKeys)[number];
/** A limit that is not named is not included. 9007199254740991 means unlimited. */
export type OperatorPlanEntitlements = Partial<Record<EntitlementKey, number>>;
const limit = { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER } as const;
const entitlements: ApiPropertyOptions = {
  type: "object",
  description: "Limits by key. 0 or missing: not included. 9007199254740991: unlimited.",
  selfRequired: true,
  additionalProperties: false,
  properties: Object.fromEntries(entitlementKeys.map((key) => [key, limit])),
};

export class OperatorPlanSummary {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: (typeof statuses)[number];
  /** Of the published version, or of the draft of a plan that was never published. */
  @ApiProperty(number) number!: number;
  @ApiProperty({ ...number, nullable: true }) draftNumber!: number | null;
  @ApiProperty({ type: Boolean }) isDefault!: boolean;
  @ApiProperty({ type: Boolean }) sample!: boolean;
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty(price) monthlyMinor!: number | null;
  @ApiProperty(price) yearlyMinor!: number | null;
  @ApiProperty(count) trialDays!: number;
  @ApiProperty(count) subscribers!: number;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty(number) version!: number;
}
export class OperatorPlanListResponse {
  @ApiProperty({ type: [OperatorPlanSummary] }) data!: OperatorPlanSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorPlanCounts {
  @ApiProperty(count) onSale!: number;
  @ApiProperty(count) drafts!: number;
  @ApiProperty(count) subscriptions!: number;
  @ApiProperty(count) olderVersion!: number;
  /** Whether this server can take payments at all, and for real money or not. */
  @ApiProperty({ type: String, enum: ["LIVE", "TEST", "OFF"] }) payments!: "LIVE" | "TEST" | "OFF";
}
export class OperatorPlanCountsResponse {
  @ApiProperty({ type: OperatorPlanCounts }) data!: OperatorPlanCounts;
}

export class OperatorPlanModuleFacts {
  @ApiProperty(modules) key!: OperatorPlanModule;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ ...modules, isArray: true }) requires!: OperatorPlanModule[];
  @ApiProperty({ type: String, enum: ["GENERAL", "BETA", "PREVIEW", "PLANNED"] }) availability!: "GENERAL" | "BETA" | "PREVIEW" | "PLANNED";
}
export class OperatorPlanEntitlementFacts {
  @ApiProperty({ type: String, enum: [...entitlementKeys] }) key!: EntitlementKey;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["LIMIT", "QUOTA", "NUMBER"] }) kind!: "LIMIT" | "QUOTA" | "NUMBER";
  @ApiProperty({ ...modules, nullable: true, enum: [...operatorPlanModules, null] }) module!: OperatorPlanModule | null;
  /** Whether it can be unlimited. */
  @ApiProperty({ type: Boolean }) unlimited!: boolean;
}
export class OperatorPlanCatalogue {
  @ApiProperty({ type: [OperatorPlanModuleFacts] }) modules!: OperatorPlanModuleFacts[];
  @ApiProperty({ type: [OperatorPlanEntitlementFacts] }) entitlements!: OperatorPlanEntitlementFacts[];
  /** Of new plans; null while there is no default plan. */
  @ApiProperty({ type: String, nullable: true }) currency!: string | null;
  @ApiProperty(count) trialDays!: number;
}
export class OperatorPlanCatalogueResponse {
  @ApiProperty({ type: OperatorPlanCatalogue }) data!: OperatorPlanCatalogue;
}

export class OperatorPlanAddon {
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, enum: [...operatorPlanAddonEntitlements] }) entitlement!: OperatorPlanAddonEntitlement;
  @ApiProperty({ type: "integer", minimum: 1 }) amount!: number;
  /** For the whole subscription. Null: not sold that way. */
  @ApiProperty({ type: "integer", minimum: 1, maximum: 99_999_999, nullable: true }) monthlyMinor!: number | null;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 99_999_999, nullable: true }) yearlyMinor!: number | null;
}
export class OperatorPlanVersion {
  @ApiProperty(number) number!: number;
  @ApiProperty({ type: String, enum: states }) state!: (typeof states)[number];
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: String }) note!: string;
  @ApiProperty(price) monthlyMinor!: number | null;
  @ApiProperty(price) yearlyMinor!: number | null;
  @ApiProperty(count) trialDays!: number;
  @ApiProperty({ ...modules, isArray: true }) modules!: OperatorPlanModule[];
  @ApiProperty(entitlements) entitlements!: OperatorPlanEntitlements;
  @ApiProperty({ type: [OperatorPlanAddon] }) addons!: OperatorPlanAddon[];
  @ApiProperty({ type: Boolean }) sample!: boolean;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) publishedAt!: string | null;
  /** Null when it came from the plan file. */
  @ApiProperty({ type: String, nullable: true }) publishedBy!: string | null;
}
const changeKinds = ["NAME", "DESCRIPTION", "MONTHLY", "YEARLY", "TRIAL", "MODULE", "ENTITLEMENT", "ADDON"] as const;
export class OperatorPlanChange {
  @ApiProperty({ type: String, enum: changeKinds }) kind!: (typeof changeKinds)[number];
  @ApiProperty({ type: String, nullable: true }) key!: string | null;
  @ApiProperty({ type: String, nullable: true }) from!: string | null;
  @ApiProperty({ type: String, nullable: true }) to!: string | null;
}
export class OperatorPlanIssue {
  @ApiProperty({ type: String }) field!: string;
  @ApiProperty({ type: String }) message!: string;
}
export class OperatorPlanIssues {
  @ApiProperty({ type: [OperatorPlanIssue] }) errors!: OperatorPlanIssue[];
  @ApiProperty({ type: [OperatorPlanIssue] }) warnings!: OperatorPlanIssue[];
}
export class OperatorPlanIssuesResponse {
  @ApiProperty({ type: OperatorPlanIssues }) data!: OperatorPlanIssues;
}
export class OperatorPlanDraft {
  @ApiProperty({ type: OperatorPlanVersion }) contents!: OperatorPlanVersion;
  @ApiProperty({ type: OperatorPlanIssues }) issues!: OperatorPlanIssues;
  /** From the published version; none for a plan that was never published. */
  @ApiProperty({ type: [OperatorPlanChange] }) changes!: OperatorPlanChange[];
}
export class OperatorPlan extends OperatorPlanSummary {
  /** The version on offer, or the last one that was. Missing when none was published. */
  @ApiPropertyOptional({ type: OperatorPlanVersion }) published?: OperatorPlanVersion;
  @ApiPropertyOptional({ type: OperatorPlanDraft }) draft?: OperatorPlanDraft;
}
export class OperatorPlanResponse {
  @ApiProperty({ type: OperatorPlan }) data!: OperatorPlan;
}

export class OperatorComparedPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: Boolean }) isDefault!: boolean;
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty({ type: OperatorPlanVersion }) contents!: OperatorPlanVersion;
}
export class OperatorPlanComparisonResponse {
  @ApiProperty({ type: [OperatorComparedPlan] }) data!: OperatorComparedPlan[];
}

export class OperatorPlanHistoryEntry extends OperatorPlanVersion {
  /** From the version before; none for the first. */
  @ApiProperty({ type: [OperatorPlanChange] }) changes!: OperatorPlanChange[];
  @ApiProperty(count) subscribers!: number;
}
export class OperatorPlanHistoryResponse {
  @ApiProperty({ type: [OperatorPlanHistoryEntry] }) data!: OperatorPlanHistoryEntry[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

const subscriberStates = ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED"] as const;
export class OperatorPlanSubscriber {
  @ApiProperty({ type: String, format: "uuid" }) businessId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(number) number!: number;
  @ApiProperty({ type: String, enum: subscriberStates }) state!: (typeof subscriberStates)[number];
  @ApiProperty({ type: String, enum: ["MONTH", "YEAR"] }) interval!: "MONTH" | "YEAR";
  @ApiProperty(count) seats!: number;
}
export class OperatorPlanSubscriberListResponse {
  @ApiProperty({ type: [OperatorPlanSubscriber] }) data!: OperatorPlanSubscriber[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

/** What someone writes in a draft. A price of null: not sold that way. */
export class OperatorPlanContentsInput {
  @ApiProperty({ ...price, maximum: 99_999_999 }) monthlyMinor!: number | null;
  @ApiProperty({ ...price, maximum: 99_999_999 }) yearlyMinor!: number | null;
  @ApiProperty({ ...count, maximum: 90 }) trialDays!: number;
  @ApiProperty({ ...modules, isArray: true, uniqueItems: true }) modules!: OperatorPlanModule[];
  @ApiProperty(entitlements) entitlements!: OperatorPlanEntitlements;
  @ApiPropertyOptional({ type: [OperatorPlanAddon], maxItems: MAX_ADDONS }) addons?: OperatorPlanAddon[];
}
export class OperatorPlanInput extends OperatorPlanContentsInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 160 }) description!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 120 }) note!: string;
}
export class OperatorPlanDraftInput extends OperatorPlanInput {
  @ApiProperty(number) version!: number;
}
export class OperatorPlanDiscardInput {
  @ApiProperty(number) version!: number;
}
export class OperatorPlanDiscarded {
  /** The plan was never published, so it went with its draft. */
  @ApiProperty({ type: Boolean }) planDeleted!: boolean;
}
export class OperatorPlanDiscardedResponse {
  @ApiProperty({ type: OperatorPlanDiscarded }) data!: OperatorPlanDiscarded;
}
export class OperatorPlanPublishInput {
  @ApiProperty(number) version!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) confirmName!: string;
}
export class OperatorPlanArchiveInput {
  @ApiProperty(number) version!: number;
  @ApiProperty({ type: String, minLength: 10, maxLength: 500 }) reason!: string;
}
