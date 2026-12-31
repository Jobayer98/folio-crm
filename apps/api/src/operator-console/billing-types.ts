import { operatorDisputeStates, operatorInvoiceStatuses, operatorPaymentStatuses, operatorRefundStates } from "@folio/contracts/operator-console";
import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const day = { type: String, format: "date" } as const;
const count = { type: "integer", minimum: 0 } as const;
const amount = { type: "integer" } as const;
const text = { type: String } as const;
const maybe = <T extends object>(shape: T) => ({ ...shape, nullable: true }) as const;
const page = { type: "integer", minimum: 0, maximum: 10000 } as const;
const invoiceStatus = { type: String, enum: [...operatorInvoiceStatuses] } as const;
type InvoiceStatus = (typeof operatorInvoiceStatuses)[number];

export class OperatorNetRevenueMonth {
  @ApiProperty({ type: String, pattern: "^[0-9]{4}-[0-9]{2}$" }) month!: string;
  @ApiProperty(count) collectedMinor!: number;
  @ApiProperty(count) refundedMinor!: number;
  @ApiProperty(count) disputedMinor!: number;
  @ApiProperty(amount) netMinor!: number;
}
export class OperatorNetRevenueCurrency {
  @ApiProperty(text) currency!: string;
  @ApiProperty(count) collectedMinor!: number;
  @ApiProperty(count) refundedMinor!: number;
  /** Taken back by banks in disputes that began in these days and are open or lost. */
  @ApiProperty(count) disputedMinor!: number;
  @ApiProperty(count) failed!: number;
  @ApiProperty(count) failedMinor!: number;
  /** Open invoices now. */
  @ApiProperty(count) outstanding!: number;
  @ApiProperty(count) outstandingMinor!: number;
  @ApiProperty({ type: [OperatorNetRevenueMonth] }) months!: OperatorNetRevenueMonth[];
}
export class OperatorRevenueRange {
  @ApiProperty(day) from!: string;
  @ApiProperty(day) to!: string;
}
export class OperatorRevenue {
  @ApiProperty({ type: OperatorRevenueRange }) range!: OperatorRevenueRange;
  @ApiProperty({ type: [OperatorNetRevenueCurrency] }) currencies!: OperatorNetRevenueCurrency[];
}
export class OperatorRevenueResponse {
  @ApiProperty({ type: OperatorRevenue }) data!: OperatorRevenue;
}

export class OperatorPayment {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty(text) businessName!: string;
  @ApiProperty(maybe(uuid)) invoiceId!: string | null;
  @ApiProperty(maybe(text)) invoiceNumber!: string | null;
  @ApiProperty({ type: String, enum: [...operatorPaymentStatuses] }) status!: (typeof operatorPaymentStatuses)[number];
  @ApiProperty(text) currency!: string;
  @ApiProperty(count) amountMinor!: number;
  @ApiProperty(count) refundedMinor!: number;
  /** What can still be given back; 0 when that is less than 0.50, and while a dispute is open or after it is lost. */
  @ApiProperty(count) refundableMinor!: number;
  /** The result of a refund is not known yet. */
  @ApiProperty({ type: Boolean }) refundOpen!: boolean;
  @ApiProperty(maybe(text)) method!: string | null;
  @ApiProperty(maybe(text)) cardBrand!: string | null;
  @ApiProperty(maybe(text)) cardLast4!: string | null;
  @ApiProperty(maybe(text)) failureCode!: string | null;
  @ApiProperty(dateTime) occurredAt!: string;
}
export class OperatorPaymentListResponse {
  @ApiProperty({ type: [OperatorPayment] }) data!: OperatorPayment[];
  @ApiProperty(page) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

export class OperatorInvoiceSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty(text) businessName!: string;
  @ApiProperty(maybe(text)) number!: string | null;
  @ApiProperty(invoiceStatus) status!: InvoiceStatus;
  @ApiProperty(text) currency!: string;
  @ApiProperty(amount) totalMinor!: number;
  /** Still to be paid. */
  @ApiProperty(count) dueMinor!: number;
  @ApiProperty(count) attempts!: number;
  @ApiProperty(maybe(dateTime)) nextAttemptAt!: string | null;
  @ApiProperty(dateTime) issuedAt!: string;
  @ApiProperty(maybe(dateTime)) dueAt!: string | null;
  @ApiProperty(maybe(dateTime)) paidAt!: string | null;
  @ApiProperty(maybe(dateTime)) failedAt!: string | null;
  /** The bank's or Stripe's word for the last failure. */
  @ApiProperty(maybe(text)) failureCode!: string | null;
  /** An attempt was asked for whose result is not known yet. */
  @ApiProperty(maybe(dateTime)) retryAskedAt!: string | null;
}
export class OperatorInvoiceListResponse {
  @ApiProperty({ type: [OperatorInvoiceSummary] }) data!: OperatorInvoiceSummary[];
  @ApiProperty(page) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

export class OperatorRefund {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty(text) businessName!: string;
  @ApiProperty(uuid) paymentId!: string;
  @ApiProperty(maybe(uuid)) invoiceId!: string | null;
  @ApiProperty(maybe(text)) invoiceNumber!: string | null;
  @ApiProperty({ type: String, enum: [...operatorRefundStates] }) state!: (typeof operatorRefundStates)[number];
  @ApiProperty(text) currency!: string;
  @ApiProperty(count) amountMinor!: number;
  /** Null for a refund that was made at Stripe. */
  @ApiProperty(maybe(text)) reason!: string | null;
  @ApiProperty(maybe(text)) requestedBy!: string | null;
  @ApiProperty(maybe(text)) failureCode!: string | null;
  @ApiProperty(dateTime) occurredAt!: string;
}
export class OperatorRefundResponse {
  @ApiProperty({ type: OperatorRefund }) data!: OperatorRefund;
}
export class OperatorRefundListResponse {
  @ApiProperty({ type: [OperatorRefund] }) data!: OperatorRefund[];
  @ApiProperty(page) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

export class OperatorInvoiceLine {
  @ApiProperty(text) description!: string;
  @ApiProperty({ type: "integer", nullable: true }) quantity!: number | null;
  @ApiProperty(amount) amountMinor!: number;
  @ApiProperty(maybe(dateTime)) from!: string | null;
  @ApiProperty(maybe(dateTime)) to!: string | null;
}
export class OperatorDispute {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) paymentId!: string;
  @ApiProperty({ type: String, enum: [...operatorDisputeStates] }) state!: (typeof operatorDisputeStates)[number];
  @ApiProperty(text) currency!: string;
  @ApiProperty(count) amountMinor!: number;
  @ApiProperty(maybe(text)) reason!: string | null;
  /** Until when Stripe takes an answer; null when none is awaited. */
  @ApiProperty(maybe(dateTime)) respondBy!: string | null;
  @ApiProperty(dateTime) openedAt!: string;
}
export class OperatorInvoice extends OperatorInvoiceSummary {
  @ApiProperty(amount) subtotalMinor!: number;
  @ApiProperty(count) discountMinor!: number;
  @ApiProperty(maybe(uuid)) couponId!: string | null;
  @ApiProperty(maybe(text)) couponCode!: string | null;
  @ApiProperty(count) couponMinor!: number;
  @ApiProperty({ type: [OperatorInvoiceLine] }) lines!: OperatorInvoiceLine[];
  @ApiProperty({ type: Boolean }) moreLines!: boolean;
  /** Only for those who may see businesses. */
  @ApiProperty(maybe(text)) ownerEmail!: string | null;
  @ApiProperty({ type: [OperatorPayment] }) payments!: OperatorPayment[];
  @ApiProperty({ type: [OperatorRefund] }) refunds!: OperatorRefund[];
  @ApiProperty({ type: [OperatorDispute] }) disputes!: OperatorDispute[];
}
export class OperatorInvoiceResponse {
  @ApiProperty({ type: OperatorInvoice }) data!: OperatorInvoice;
}
export class OperatorInvoiceFile {
  @ApiProperty(text) url!: string;
}
export class OperatorInvoiceFileResponse {
  @ApiProperty({ type: OperatorInvoiceFile }) data!: OperatorInvoiceFile;
}

export class OperatorRefundInput {
  /** A new ID for each refund, and the same one when it is sent again. */
  @ApiProperty(uuid) requestId!: string;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 99_999_999 }) amountMinor!: number;
  @ApiProperty({ type: String, minLength: 10, maxLength: 300 }) reason!: string;
}
export class OperatorRetry {
  @ApiProperty({ type: String, enum: ["PAID", "DECLINED", "UNKNOWN"] }) result!: "PAID" | "DECLINED" | "UNKNOWN";
  @ApiProperty(maybe(text)) failureCode!: string | null;
}
export class OperatorRetryResponse {
  @ApiProperty({ type: OperatorRetry }) data!: OperatorRetry;
}
export class OperatorInvoiceEmail {
  @ApiProperty(count) sent!: number;
}
export class OperatorInvoiceEmailResponse {
  @ApiProperty({ type: OperatorInvoiceEmail }) data!: OperatorInvoiceEmail;
}
