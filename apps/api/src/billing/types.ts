import { ApiProperty, ApiPropertyOptional, getSchemaPath, type ApiPropertyOptions } from "@nestjs/swagger";
import { MAX_ADDONS } from "@folio/contracts/billing";
import { addonEntitlements, type AddonEntitlement, type SubscriptionState } from "@folio/database/schema/billing";

const instant = { type: String, format: "date-time", nullable: true } as const;
const count = { type: "integer", minimum: 0 } as const;
const code = { type: String, pattern: "^[a-z][a-z0-9-]{0,39}$" } as const;
const currency = { type: String, pattern: "^[A-Z]{3}$" } as const;

export class BillingAddon {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: [...addonEntitlements] }) entitlement!: AddonEntitlement;
  @ApiProperty({ type: "integer", minimum: 1, description: "By how much it raises the limit." }) amount!: number;
  @ApiProperty({ ...count, description: "For the whole subscription and one interval, in the currency's smallest unit." }) priceMinor!: number;
}
export class BillingModule {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class BillingPlan {
  @ApiProperty(code) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, description: "Who it is for. Empty when nothing was written." }) description!: string;
  @ApiProperty({ type: String, enum: ["MONTH", "YEAR"] }) interval!: "MONTH" | "YEAR";
  @ApiProperty({ ...count, description: "For one seat and one interval, in the currency's smallest unit." }) priceMinor!: number;
  @ApiProperty(currency) currency!: string;
  @ApiProperty({ type: Boolean }) isDefault!: boolean;
  @ApiProperty({ type: Boolean, description: "An example, not an offer." }) sample!: boolean;
  @ApiProperty({ type: Boolean, description: "Whether checkout can sell it now." }) available!: boolean;
  @ApiProperty({ type: [BillingModule], description: "The parts of Folio that a workspace with this plan can use now." }) modules!: BillingModule[];
  @ApiProperty({
    type: "object",
    additionalProperties: { type: "integer", minimum: 0 },
    description: "What the plan includes, by entitlement key. A key that is missing is not included; 9007199254740991 is unlimited.",
  })
  entitlements!: Partial<Record<string, number>>;
  @ApiProperty({ type: [BillingAddon], description: "What can be bought with it now. Empty in `getBilling`." }) addons!: BillingAddon[];
}
export class BillingPlanListResponse {
  @ApiProperty({ type: [BillingPlan] }) data!: BillingPlan[];
}
export class BillingSeats {
  @ApiProperty({ ...count, description: "Active members." }) used!: number;
  @ApiProperty(count) limit!: number;
}
export class BillingMeter {
  @ApiProperty({ type: String, enum: ["campaign_emails_month", "whatsapp_conversations_month", "ai_credits_month"] }) key!: string;
  @ApiProperty(count) used!: number;
  @ApiProperty(count) limit!: number;
}
export class BillingHeldAddon extends BillingAddon {
  @ApiProperty({ type: "integer", minimum: 1 }) quantity!: number;
}
export interface BillingDiscount {
  code: string;
  percent: number | null;
  amountMinor: number | null;
  currency: string | null;
  endsAt: string | null;
}
const discount: ApiPropertyOptions = {
  type: "object", nullable: true, selfRequired: true, required: ["code", "percent", "amountMinor", "currency", "endsAt"], description: "The coupon that lowers the next invoices. Either a percentage or an amount.",
  properties: {
    code: { type: "string" },
    percent: { type: "integer", minimum: 1, maximum: 100, nullable: true },
    amountMinor: { type: "integer", minimum: 1, nullable: true },
    currency: { type: "string", nullable: true },
    endsAt: { type: "string", format: "date-time", nullable: true },
  },
};
export interface BillingPlannedChange {
  planName: string;
  interval: "MONTH" | "YEAR";
  at: string;
  lostModules: BillingModule[];
}
const plannedChange: ApiPropertyOptions = {
  type: "object", nullable: true, selfRequired: true, required: ["planName", "interval", "at", "lostModules"], description: "What the subscription changes to by itself at the next renewal.",
  properties: {
    planName: { type: "string" },
    interval: { type: "string", enum: ["MONTH", "YEAR"] },
    at: { type: "string", format: "date-time" },
    lostModules: { type: "array", items: { $ref: getSchemaPath(BillingModule) }, description: "What the workspace can use now and not after the change. The data is kept and hidden." },
  },
};
export class Billing {
  /** Its limits include the add-ons. */
  @ApiProperty({ type: BillingPlan }) plan!: BillingPlan;
  @ApiProperty(plannedChange) plannedChange!: BillingPlannedChange | null;
  @ApiProperty({ type: [BillingHeldAddon] }) addons!: BillingHeldAddon[];
  @ApiProperty(discount) discount!: BillingDiscount | null;
  @ApiProperty({ type: String, enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] }) state!: SubscriptionState;
  @ApiProperty({ type: BillingSeats }) seats!: BillingSeats;
  @ApiProperty({ type: [BillingMeter] }) meters!: BillingMeter[];
  @ApiProperty(instant) trialEndsAt!: string | null;
  @ApiProperty(instant) periodEndsAt!: string | null;
  @ApiProperty(instant) graceEndsAt!: string | null;
  @ApiProperty({ type: Boolean, description: "Whether the portal can be opened." }) hasPaymentAccount!: boolean;
}
export class BillingResponse {
  @ApiProperty({ type: Billing }) data!: Billing;
}
export class CreateCheckoutInput {
  @ApiProperty(code) planCode!: string;
  @ApiPropertyOptional({ type: String, enum: ["MONTH", "YEAR"], description: "By the month if it is left out, where the plan is sold that way." }) interval?: "MONTH" | "YEAR";
  @ApiProperty({ type: "integer", minimum: 1, maximum: 100000 }) seats!: number;
  @ApiPropertyOptional({ type: "array", items: { type: "string", format: "uuid" }, maxItems: MAX_ADDONS, uniqueItems: true, description: "Add-ons of the plan, one of each." }) addonIds?: string[];
  @ApiPropertyOptional({ type: String, maxLength: 100, description: "4 to 20 letters and digits, in any case." }) couponCode?: string;
}
export class BillingRedirect {
  @ApiProperty({ type: String, format: "uri", description: "A page of the payment provider, valid for a short time." }) url!: string;
}
export class BillingRedirectResponse {
  @ApiProperty({ type: BillingRedirect }) data!: BillingRedirect;
}
export class BillingInvoice {
  @ApiProperty({ type: String, nullable: true }) number!: string | null;
  @ApiProperty({ type: String, format: "date-time" }) issuedAt!: string;
  @ApiProperty({ type: "integer", description: "In the currency's smallest unit. Negative for a credit." }) totalMinor!: number;
  @ApiProperty(currency) currency!: string;
  @ApiProperty({ type: String, enum: ["OPEN", "PAID", "UNCOLLECTIBLE", "VOID"] }) status!: string;
  @ApiProperty({ type: String, format: "uri", nullable: true }) pdfUrl!: string | null;
}
export class BillingInvoiceListResponse {
  @ApiProperty({ type: [BillingInvoice] }) data!: BillingInvoice[];
}
