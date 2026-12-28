import { operatorCouponDurations, operatorCouponKinds, operatorCouponStatuses } from "@folio/contracts/operator-console";
import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const day = { type: String, format: "date" } as const;
const count = { type: "integer", minimum: 0 } as const;
const code = { type: String, pattern: "^[A-Z0-9]{4,20}$" } as const;
const percent = { type: "integer", minimum: 1, maximum: 100, nullable: true } as const;
const amount = { type: "integer", minimum: 1, maximum: 99_999_999, nullable: true } as const;
const months = { type: "integer", minimum: 1, maximum: 36, nullable: true } as const;
const maxUses = { type: "integer", minimum: 1, maximum: 1_000_000, nullable: true } as const;
const kind = { type: String, enum: [...operatorCouponKinds] } as const;
const duration = { type: String, enum: [...operatorCouponDurations] } as const;
type Kind = (typeof operatorCouponKinds)[number];
type Duration = (typeof operatorCouponDurations)[number];
type Status = (typeof operatorCouponStatuses)[number];

export class OperatorCouponPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorCouponSaving {
  @ApiProperty({ type: String }) currency!: string;
  @ApiProperty(count) amountMinor!: number;
}
export class OperatorCoupon {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(code) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: [...operatorCouponStatuses] }) status!: Status;
  @ApiProperty(kind) kind!: Kind;
  @ApiProperty(percent) percent!: number | null;
  @ApiProperty(amount) amountMinor!: number | null;
  @ApiProperty({ type: String, nullable: true }) currency!: string | null;
  @ApiProperty(duration) duration!: Duration;
  @ApiProperty(months) months!: number | null;
  @ApiProperty(day) validFrom!: string;
  @ApiProperty(day) validUntil!: string;
  @ApiProperty(maxUses) maxUses!: number | null;
  @ApiProperty(count) used!: number;
  /** Held by checkouts that are open now. */
  @ApiProperty(count) pending!: number;
  /** Taken off paid invoices, without businesses that were erased. */
  @ApiProperty({ type: [OperatorCouponSaving] }) saved!: OperatorCouponSaving[];
  @ApiProperty({ type: [OperatorCouponPlan] }) plans!: OperatorCouponPlan[];
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorCouponResponse {
  @ApiProperty({ type: OperatorCoupon }) data!: OperatorCoupon;
}
export class OperatorCouponListResponse {
  @ApiProperty({ type: [OperatorCoupon] }) data!: OperatorCoupon[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorCouponCounts {
  @ApiProperty(count) active!: number;
  @ApiProperty(count) scheduled!: number;
  @ApiProperty(count) used!: number;
  /** Subscriptions whose invoices a coupon lowers now. */
  @ApiProperty(count) discounted!: number;
  /** What a new coupon can be for: the plans on sale. */
  @ApiProperty({ type: [OperatorCouponPlan] }) plans!: OperatorCouponPlan[];
  /** Of fixed amounts; null while there is no default plan. */
  @ApiProperty({ type: String, nullable: true }) currency!: string | null;
}
export class OperatorCouponCountsResponse {
  @ApiProperty({ type: OperatorCouponCounts }) data!: OperatorCouponCounts;
}
export class OperatorCouponRedemption {
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) planName!: string;
  @ApiProperty(dateTime) redeemedAt!: string;
  /** Whether the discount still lowers its invoices. */
  @ApiProperty({ type: Boolean }) running!: boolean;
}
export class OperatorCouponRedemptionListResponse {
  @ApiProperty({ type: [OperatorCouponRedemption] }) data!: OperatorCouponRedemption[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

export class OperatorCouponInput {
  @ApiProperty(code) code!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) name!: string;
  @ApiProperty(kind) kind!: Kind;
  @ApiProperty(percent) percent!: number | null;
  @ApiProperty(amount) amountMinor!: number | null;
  @ApiProperty(duration) duration!: Duration;
  @ApiProperty(months) months!: number | null;
  @ApiProperty(day) validFrom!: string;
  @ApiProperty(day) validUntil!: string;
  @ApiProperty(maxUses) maxUses!: number | null;
  @ApiProperty({ type: "array", items: { type: "string", pattern: "^[a-z][a-z0-9-]{0,39}$" }, minItems: 1, maxItems: 100, uniqueItems: true }) planCodes!: string[];
}
export class OperatorCouponUpdateInput extends OperatorCouponInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorCouponEnabledInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
}
