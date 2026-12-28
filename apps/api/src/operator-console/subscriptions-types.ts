import { operatorCancelCategories, operatorSubscriptionActions, operatorSubscriptionStatuses, type OperatorCancelCategory, type OperatorPlanModule, type OperatorSubscriptionAction, type OperatorSubscriptionEventKind, type OperatorSubscriptionStatus, operatorPlanModules, operatorSubscriptionEventKinds } from "@folio/contracts/operator-console";
import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";
import { entitlementFacts } from "../billing/public.js";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const noDateTime = { ...dateTime, nullable: true } as const;
const text = { type: String } as const;
const noText = { type: String, nullable: true } as const;
const minor = { type: "integer", minimum: 0 } as const;
const number = { type: "integer", minimum: 1 } as const;
const entitlementKeys = entitlementFacts.map(({ key }) => key);
type EntitlementKey = (typeof entitlementKeys)[number];
const intervals = ["MONTH", "YEAR"] as const;
const interval = { type: String, enum: [...intervals] } as const;
const reason = { type: String, minLength: 10, maxLength: 500 } as const;
const planCode = { type: String, pattern: "^[a-z][a-z0-9-]{0,39}$" } as const;
type Interval = (typeof intervals)[number];
const nextKinds = ["TRIAL_ENDS", "RENEWS", "ENDS", "READ_ONLY", "PAUSED", "CANCELED", "EXPIRED"] as const;
/** An object or null, with everything in it required. */
const orNull = (properties: Record<string, object>): ApiPropertyOptions => ({ type: "object", nullable: true, selfRequired: true, required: Object.keys(properties), properties }) as ApiPropertyOptions;
const s = { type: "string" } as const;
const sNull = { type: "string", nullable: true } as const;
const time = { type: "string", format: "date-time" } as const;
const timeNull = { ...time, nullable: true } as const;

export class OperatorSubscriptionSummary {
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty(text) businessName!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) businessStatus!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty(text) planCode!: string;
  @ApiProperty(text) planName!: string;
  @ApiProperty(number) planVersion!: number;
  @ApiProperty(text) currency!: string;
  @ApiProperty(interval) interval!: Interval;
  @ApiProperty(number) seats!: number;
  @ApiProperty({ type: String, enum: [...operatorSubscriptionStatuses] }) status!: OperatorSubscriptionStatus;
  /** It was canceled and goes on until the end of the period. */
  @ApiProperty({ type: Boolean }) ending!: boolean;
  @ApiProperty({ type: Boolean }) readOnly!: boolean;
  @ApiProperty(minor) mrrMinor!: number;
  @ApiProperty({ type: String, enum: [...nextKinds, null], nullable: true }) nextKind!: (typeof nextKinds)[number] | null;
  @ApiProperty(noDateTime) nextAt!: string | null;
  @ApiProperty({ type: String, enum: [...operatorSubscriptionEventKinds, null], nullable: true }) pending!: OperatorSubscriptionEventKind | null;
  @ApiProperty({ type: String, enum: [...operatorSubscriptionActions], isArray: true }) actions!: OperatorSubscriptionAction[];
}
export class OperatorSubscriptionListResponse {
  @ApiProperty({ type: [OperatorSubscriptionSummary] }) data!: OperatorSubscriptionSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorSubscriptionMrr {
  @ApiProperty(text) currency!: string;
  @ApiProperty(minor) mrrMinor!: number;
}
export class OperatorSubscriptionPlanName {
  @ApiProperty(text) code!: string;
  @ApiProperty(text) name!: string;
}
export class OperatorSubscriptionOffer {
  @ApiProperty(text) code!: string;
  @ApiProperty(text) name!: string;
  @ApiProperty(number) version!: number;
  @ApiProperty(text) currency!: string;
  @ApiProperty({ ...minor, nullable: true }) monthlyMinor!: number | null;
  @ApiProperty({ ...minor, nullable: true }) yearlyMinor!: number | null;
}
export class OperatorSubscriptionCounts {
  @ApiProperty({ type: [OperatorSubscriptionMrr] }) mrr!: OperatorSubscriptionMrr[];
  /** With those that end at the end of their period, which `ending` counts. */
  @ApiProperty(minor) active!: number;
  @ApiProperty(minor) ending!: number;
  @ApiProperty(minor) trialing!: number;
  @ApiProperty(minor) pastDue!: number;
  @ApiProperty(minor) paused!: number;
  @ApiProperty(minor) canceled!: number;
  @ApiProperty(minor) expired!: number;
  /** Every plan that a subscription has. */
  @ApiProperty({ type: [OperatorSubscriptionPlanName] }) plans!: OperatorSubscriptionPlanName[];
  /** What is on sale. */
  @ApiProperty({ type: [OperatorSubscriptionOffer] }) offers!: OperatorSubscriptionOffer[];
}
export class OperatorSubscriptionCountsResponse {
  @ApiProperty({ type: OperatorSubscriptionCounts }) data!: OperatorSubscriptionCounts;
}
export class OperatorSubscriptionAddon {
  @ApiProperty(text) name!: string;
  @ApiProperty(number) quantity!: number;
  @ApiProperty(minor) priceMinor!: number;
}
export class OperatorSubscriptionEvent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: [...operatorSubscriptionEventKinds] }) kind!: OperatorSubscriptionEventKind;
  /** `SENDING`: Stripe has not confirmed it yet. */
  @ApiProperty({ type: String, enum: ["SENDING", "DONE", "FAILED"] }) state!: "SENDING" | "DONE" | "FAILED";
  @ApiProperty(noText) from!: string | null;
  @ApiProperty(noText) to!: string | null;
  @ApiProperty({ type: String, enum: [...intervals, null], nullable: true }) interval!: Interval | null;
  @ApiProperty({ type: "integer", nullable: true }) prorationMinor!: number | null;
  @ApiProperty(noText) currency!: string | null;
  @ApiProperty({ type: "integer", nullable: true }) days!: number | null;
  @ApiProperty(noDateTime) at!: string | null;
  @ApiProperty({ type: String, enum: [...operatorCancelCategories, null], nullable: true }) category!: OperatorCancelCategory | null;
  @ApiProperty(noText) reason!: string | null;
  @ApiProperty(noText) by!: string | null;
  @ApiProperty(noText) failureCode!: string | null;
  @ApiProperty(dateTime) occurredAt!: string;
}
export interface OperatorSubscriptionCoupon {
  id: string;
  code: string;
  percent: number | null;
  amountMinor: number | null;
  currency: string | null;
  endsAt: string | null;
}
export interface OperatorSubscriptionPlanned {
  planCode: string;
  planName: string;
  planVersion: number;
  interval: Interval;
  amountMinor: number;
  at: string;
}
export interface OperatorSubscriptionRenewal {
  at: string;
  amountMinor: number;
  discountMinor: number;
  differenceMinor: number;
  method: string | null;
  cardLast4: string | null;
}
export interface OperatorSubscriptionUnpaid {
  invoices: number;
  amountMinor: number;
  currency: string;
  invoiceId: string;
}
const whole = { type: "integer", nullable: true } as const;
const plainInterval = { type: "string", enum: [...intervals] };
export class OperatorSubscription extends OperatorSubscriptionSummary {
  @ApiProperty(dateTime) startedAt!: string;
  @ApiProperty(noDateTime) periodEndsAt!: string | null;
  @ApiProperty(noText) ownerEmail!: string | null;
  /** Of one seat for one interval. */
  @ApiProperty(minor) priceMinor!: number;
  @ApiProperty({ type: [OperatorSubscriptionAddon] }) addons!: OperatorSubscriptionAddon[];
  @ApiProperty(orNull({ id: { type: "string", format: "uuid" }, code: s, percent: whole, amountMinor: whole, currency: sNull, endsAt: timeNull })) coupon!: OperatorSubscriptionCoupon | null;
  @ApiProperty(orNull({ planCode: s, planName: s, planVersion: number, interval: plainInterval, amountMinor: minor, at: time })) planned!: OperatorSubscriptionPlanned | null;
  @ApiProperty(orNull({ at: time, amountMinor: minor, discountMinor: minor, differenceMinor: { type: "integer" }, method: sNull, cardLast4: sNull })) renewal!: OperatorSubscriptionRenewal | null;
  @ApiProperty(orNull({ invoices: number, amountMinor: minor, currency: s, invoiceId: { type: "string", format: "uuid" } })) unpaid!: OperatorSubscriptionUnpaid | null;
  @ApiProperty({ type: [OperatorSubscriptionEvent] }) events!: OperatorSubscriptionEvent[];
}
export class OperatorSubscriptionResponse {
  @ApiProperty({ type: OperatorSubscription }) data!: OperatorSubscription;
}
export class OperatorSubscriptionChangeLimit {
  @ApiProperty({ type: String, enum: entitlementKeys }) key!: EntitlementKey;
  @ApiProperty(minor) used!: number;
  @ApiProperty(minor) limit!: number;
}
export class OperatorSubscriptionChange {
  @ApiProperty({ type: String, enum: ["NOW", "RENEWAL", "START"] }) timing!: "NOW" | "RENEWAL" | "START";
  @ApiProperty(noDateTime) at!: string | null;
  @ApiProperty(text) planCode!: string;
  @ApiProperty(text) planName!: string;
  @ApiProperty(number) planVersion!: number;
  @ApiProperty(interval) interval!: Interval;
  @ApiProperty(text) currency!: string;
  @ApiProperty(number) seats!: number;
  /** One interval now, one after the change, and that less the coupon that runs. */
  @ApiProperty(minor) currentMinor!: number;
  @ApiProperty(minor) totalMinor!: number;
  @ApiProperty(minor) chargedMinor!: number;
  @ApiProperty({ type: "integer", nullable: true }) prorationMinor!: number | null;
  @ApiProperty(noDateTime) prorationAt!: string | null;
  /** What is used now beyond what the new plan allows. */
  @ApiProperty({ type: [OperatorSubscriptionChangeLimit] }) exceeded!: OperatorSubscriptionChangeLimit[];
  @ApiProperty({ type: String, enum: [...operatorPlanModules], isArray: true }) modulesLost!: OperatorPlanModule[];
  @ApiProperty({ type: [String] }) addonsKept!: string[];
  @ApiProperty({ type: [String] }) addonsLost!: string[];
  @ApiProperty({ type: Boolean }) replacesPlanned!: boolean;
  @ApiProperty({ type: Boolean }) payable!: boolean;
  @ApiProperty(number) version!: number;
}
export class OperatorSubscriptionChangeResponse {
  @ApiProperty({ type: OperatorSubscriptionChange }) data!: OperatorSubscriptionChange;
}

export class OperatorPlanChoiceInput {
  @ApiProperty(planCode) planCode!: string;
  @ApiProperty(interval) interval!: Interval;
}
export class OperatorSubscriptionChangeInput {
  @ApiProperty(uuid) requestId!: string;
  @ApiProperty(planCode) planCode!: string;
  @ApiProperty(interval) interval!: Interval;
  @ApiProperty(number) version!: number;
  @ApiProperty(noDateTime) prorationAt!: string | null;
  @ApiProperty(reason) reason!: string;
}
export class OperatorSubscriptionRequestInput {
  @ApiProperty(uuid) requestId!: string;
}
export class OperatorSubscriptionReasonInput {
  @ApiProperty(uuid) requestId!: string;
  @ApiProperty(reason) reason!: string;
}
export class OperatorTrialInput {
  @ApiProperty(uuid) requestId!: string;
  @ApiProperty({ type: "integer", enum: [3, 7, 14] }) days!: 3 | 7 | 14;
  @ApiProperty(reason) reason!: string;
}
export class OperatorSubscriptionCancelInput {
  @ApiProperty(uuid) requestId!: string;
  @ApiProperty({ type: String, enum: ["NOW", "PERIOD_END"] }) when!: "NOW" | "PERIOD_END";
  @ApiProperty({ type: String, enum: [...operatorCancelCategories] }) category!: OperatorCancelCategory;
  @ApiProperty(reason) reason!: string;
}
