import { quotePdfStatuses, quoteStatuses, targetMetrics, targetSubjects, type QuotePdfStatus, type QuoteStatus, type TargetMetric, type TargetSubject } from "@folio/contracts/sales-operations";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/sales-operations/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/sales-operations, not these classes.
const instant = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const sku = { type: String, pattern: "^[A-Za-z0-9._-]{1,40}$" } as const;
const name = { type: String, minLength: 1, maxLength: 200 } as const;
const description = { type: String, nullable: true, maxLength: 2000 } as const;
const unit = { type: String, minLength: 1, maxLength: 20 } as const;
const priceIn = { type: String, pattern: String.raw`^(0|[1-9][0-9]{0,12})(\.[0-9]{1,2})?$` };
const priceOut = { type: String, pattern: String.raw`^(0|[1-9][0-9]{0,12})\.[0-9]{2}$` };

export class Product {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty(sku) sku!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(description) description!: string | null;
  @ApiProperty(unit) unit!: string;
  @ApiProperty(priceOut) unitPrice!: string;
  @ApiProperty({ type: Boolean }) active!: boolean;
  @ApiProperty({ ...instant, nullable: true }) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class ProductResponse {
  @ApiProperty({ type: Product }) data!: Product;
}
export class ProductListResponse {
  @ApiProperty({ type: [Product] }) data!: Product[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
}
export class CreateProductInput {
  @ApiProperty(sku) sku!: string;
  @ApiProperty(name) name!: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiProperty(unit) unit!: string;
  @ApiProperty(priceIn) unitPrice!: string;
  @ApiPropertyOptional({ type: Boolean }) active?: boolean;
}
export class UpdateProductInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(sku) sku?: string;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiPropertyOptional(unit) unit?: string;
  @ApiPropertyOptional(priceIn) unitPrice?: string;
  @ApiPropertyOptional({ type: Boolean }) active?: boolean;
}
export class RestoreProductInput {
  @ApiProperty(version) expectedVersion!: number;
}

const uuid = { type: String, format: "uuid" } as const;
const day = { type: String, format: "date" } as const;
const status = { type: String, enum: quoteStatuses } as const;
const note = { type: String, nullable: true, maxLength: 500 } as const;
const number = { type: String, minLength: 1, maxLength: 40 } as const;
const prefix = { type: String, pattern: "^[A-Za-z0-9./_-]{1,10}$" } as const;
const lineUnit = { type: String, nullable: true, maxLength: 20 } as const;

export class QuoteSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(status) status!: QuoteStatus;
  @ApiProperty(day) validUntil!: string;
  @ApiProperty(priceOut) subtotal!: string;
  @ApiProperty({ ...instant, nullable: true }) sentAt!: string | null;
  @ApiProperty(instant) createdAt!: string;
}
export class QuoteLine {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ ...uuid, nullable: true }) productId!: string | null;
  @ApiProperty({ type: String, nullable: true }) sku!: string | null;
  @ApiProperty(name) name!: string;
  @ApiProperty(description) description!: string | null;
  @ApiProperty(lineUnit) unit!: string | null;
  @ApiProperty({ type: String, pattern: String.raw`^(0|[1-9][0-9]{0,8})\.[0-9]{3}$` }) quantity!: string;
  @ApiProperty(priceOut) unitPrice!: string;
  @ApiProperty({ type: String, pattern: String.raw`^(100|[1-9]?[0-9])\.[0-9]{2}$` }) discountPercent!: string;
  @ApiProperty(priceOut) lineTotal!: string;
}
export class QuoteVersion {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(status) status!: QuoteStatus;
  @ApiProperty({ ...instant, nullable: true }) sentAt!: string | null;
}
export class QuoteDeal {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
}
export interface QuoteContact {
  id: string;
  name: string | null;
  restricted: boolean;
}
const nameOrNull = { type: "string", nullable: true } as const;
const nullableObject = (required: string[], properties: Record<string, object>) => ({ type: "object", nullable: true, required, properties, selfRequired: true }) as const;
const quoteContact = nullableObject(["id", "name", "restricted"], { id: { type: "string", format: "uuid" }, name: nameOrNull, restricted: { type: "boolean" } });
const decider = nullableObject(["membershipId", "name"], { membershipId: { type: "string", format: "uuid" }, name: nameOrNull });
export class QuotePerson {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}
export interface QuotePdf {
  status: QuotePdfStatus;
  fileId: string | null;
  name: string | null;
  size: number | null;
}
const quotePdf = nullableObject(["status", "fileId", "name", "size"], {
  status: { type: "string", enum: [...quotePdfStatuses] },
  fileId: { type: "string", format: "uuid", nullable: true },
  name: nameOrNull,
  size: { type: "integer", minimum: 1, nullable: true },
});
export class QuoteLink {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty({ type: QuotePerson }) createdBy!: QuotePerson;
  @ApiProperty(instant) expiresAt!: string;
  @ApiProperty({ type: "integer", minimum: 0 }) viewCount!: number;
  @ApiProperty({ ...instant, nullable: true }) lastViewedAt!: string | null;
}
export class CreateQuoteLinkInput {
  @ApiPropertyOptional(day) expiresOn?: string;
}
export class CreatedQuoteLink {
  @ApiProperty({ type: QuoteLink }) link!: QuoteLink;
  @ApiProperty({ type: String }) url!: string;
}
export class CreatedQuoteLinkResponse {
  @ApiProperty({ type: CreatedQuoteLink }) data!: CreatedQuoteLink;
}
export class QuoteDocument {
  @ApiProperty(uuid) quoteId!: string;
  @ApiProperty({ type: String }) number!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String }) dealTitle!: string;
  @ApiProperty(uuid) fileId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) size!: number;
}
export class QuoteDocumentListResponse {
  @ApiProperty({ type: [QuoteDocument], maxItems: 50 }) data!: QuoteDocument[];
}
const textOrNull = { type: String, nullable: true } as const;
export class SharedQuoteLine {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(textOrNull) sku!: string | null;
  @ApiProperty(textOrNull) description!: string | null;
  @ApiProperty(textOrNull) unit!: string | null;
  @ApiProperty({ type: String, pattern: String.raw`^(0|[1-9][0-9]{0,8})\.[0-9]{3}$` }) quantity!: string;
  @ApiProperty(priceOut) unitPrice!: string;
  @ApiProperty({ type: String, pattern: String.raw`^(100|[1-9]?[0-9])\.[0-9]{2}$` }) discountPercent!: string;
  @ApiProperty(priceOut) lineTotal!: string;
}
export class SharedQuote {
  @ApiProperty({ type: String }) workspaceName!: string;
  @ApiProperty({ type: String, pattern: "^[A-Z]{3}$" }) currency!: string;
  @ApiProperty({ type: String }) number!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, enum: quoteStatuses.filter((one) => one !== "DRAFT") }) status!: QuoteStatus;
  @ApiProperty(day) sentOn!: string;
  @ApiProperty(day) validUntil!: string;
  @ApiProperty(textOrNull) companyName!: string | null;
  @ApiProperty(textOrNull) contactName!: string | null;
  @ApiProperty(textOrNull) note!: string | null;
  @ApiProperty({ type: [SharedQuoteLine], maxItems: 200 }) lines!: SharedQuoteLine[];
  @ApiProperty(priceOut) subtotal!: string;
  @ApiProperty({ type: Boolean }) pdfReady!: boolean;
}
export class SharedQuoteResponse {
  @ApiProperty({ type: SharedQuote }) data!: SharedQuote;
}
export class Quote extends QuoteSummary {
  @ApiProperty({ type: QuoteDeal }) deal!: QuoteDeal;
  @ApiProperty(quoteContact) contact!: QuoteContact | null;
  @ApiProperty(note) note!: string | null;
  @ApiProperty({ type: [QuoteLine], maxItems: 200 }) lines!: QuoteLine[];
  @ApiProperty({ ...instant, nullable: true }) decidedAt!: string | null;
  @ApiProperty(decider) decidedBy!: QuotePerson | null;
  @ApiProperty(note) decisionNote!: string | null;
  @ApiProperty({ type: [QuoteVersion] }) versions!: QuoteVersion[];
  @ApiProperty(quotePdf) pdf!: QuotePdf | null;
  @ApiProperty({ type: [QuoteLink], maxItems: 5 }) links!: QuoteLink[];
  @ApiProperty({ type: QuotePerson }) createdBy!: QuotePerson;
  @ApiProperty(instant) updatedAt!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) rowVersion!: number;
}
export class QuoteResponse {
  @ApiProperty({ type: Quote }) data!: Quote;
}
export class QuoteListResponse {
  @ApiProperty({ type: [QuoteSummary] }) data!: QuoteSummary[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class QuoteLineInput {
  @ApiPropertyOptional(uuid) id?: string;
  @ApiPropertyOptional(uuid) productId?: string;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiPropertyOptional(lineUnit) unit?: string | null;
  @ApiPropertyOptional({ type: String, pattern: String.raw`^(0|[1-9][0-9]{0,8})(\.[0-9]{1,3})?$` }) quantity?: string;
  @ApiPropertyOptional(priceIn) unitPrice?: string;
  @ApiPropertyOptional({ type: String, pattern: String.raw`^(100(\.0{1,2})?|[1-9]?[0-9](\.[0-9]{1,2})?)$` }) discountPercent?: string;
}
export class CreateQuoteInput {
  @ApiPropertyOptional({ ...uuid, nullable: true }) contactId?: string | null;
  @ApiPropertyOptional(day) validUntil?: string;
  @ApiPropertyOptional(note) note?: string | null;
  @ApiPropertyOptional({ type: [QuoteLineInput], maxItems: 200 }) lines?: QuoteLineInput[];
}
export class UpdateQuoteInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional({ ...uuid, nullable: true }) contactId?: string | null;
  @ApiPropertyOptional(day) validUntil?: string;
  @ApiPropertyOptional(note) note?: string | null;
}
export class SetQuoteLinesInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: [QuoteLineInput], maxItems: 200 }) lines!: QuoteLineInput[];
}
export class QuoteVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}
export class AcceptQuoteInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(note) note?: string | null;
  @ApiPropertyOptional({ type: Boolean }) updateDealAmount?: boolean;
}
export class DeclineQuoteInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(note) note?: string | null;
}
export class QuoteSettings {
  @ApiProperty(prefix) prefix!: string;
  @ApiProperty({ type: String }) nextNumber!: string;
}
export class QuoteSettingsResponse {
  @ApiProperty({ type: QuoteSettings }) data!: QuoteSettings;
}
export class UpdateQuoteSettingsInput {
  @ApiProperty(prefix) prefix!: string;
}

const period = { type: String, pattern: "^20[0-9]{2}-(Q[1-4]|0[1-9]|1[0-2])$" } as const;
const metric = { type: String, enum: targetMetrics } as const;
const subjectType = { type: String, enum: targetSubjects } as const;

export class SalesTarget {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(subjectType) subjectType!: TargetSubject;
  @ApiProperty(uuid) subjectId!: string;
  @ApiProperty({ type: String }) subjectName!: string;
  @ApiProperty(period) period!: string;
  @ApiProperty(metric) metric!: TargetMetric;
  @ApiProperty({ type: String }) amount!: string;
  @ApiProperty({ type: String }) attained!: string;
  @ApiProperty({ type: Boolean }) manageable!: boolean;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class SalesTargetResponse {
  @ApiProperty({ type: SalesTarget }) data!: SalesTarget;
}
export class SalesTargetPeriod {
  @ApiProperty(period) period!: string;
  @ApiProperty(day) from!: string;
  @ApiProperty(day) to!: string;
  @ApiProperty({ type: [SalesTarget] }) targets!: SalesTarget[];
}
export class SalesTargetPeriodResponse {
  @ApiProperty({ type: SalesTargetPeriod }) data!: SalesTargetPeriod;
}
export class SetTargetInput {
  @ApiProperty(subjectType) subjectType!: TargetSubject;
  @ApiProperty(uuid) subjectId!: string;
  @ApiProperty(period) period!: string;
  @ApiProperty(metric) metric!: TargetMetric;
  @ApiProperty(priceIn) amount!: string;
}
export class UpdateTargetInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(priceIn) amount!: string;
}
