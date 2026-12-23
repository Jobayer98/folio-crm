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
