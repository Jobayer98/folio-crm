import { segmentEntities, segmentLimits } from "@folio/contracts/marketing";
import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
const entity = { type: String, enum: [...segmentEntities] };
const name = { type: String, minLength: 1, maxLength: segmentLimits.nameLength } as const;
const filterGroup = { $ref: "#/components/schemas/FilterGroup" };
/** Analytics documents the filter tree; it is named here, not imported, as in saved views. */
const filter = (required = true) => ({ ...filterGroup, required }) as unknown as ApiPropertyOptions;

export class SegmentAuthor {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class Segment {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(entity) entity!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ allOf: [filterGroup] } as ApiPropertyOptions) filter!: unknown;
  @ApiProperty({ type: SegmentAuthor }) createdBy!: SegmentAuthor;
  @ApiProperty({ type: String, nullable: true, maxLength: 300 }) problem!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class SegmentResponse {
  @ApiProperty({ type: Segment }) data!: Segment;
}
export class SegmentListResponse {
  @ApiProperty({ type: [Segment] }) data!: Segment[];
}
export class CreateSegmentInput {
  @ApiProperty(name) name!: string;
  @ApiProperty(entity) entity!: string;
  @ApiProperty(filter()) filter!: unknown;
}
export class UpdateSegmentInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiProperty({ ...name, required: false }) name?: string;
  @ApiProperty(filter(false)) filter?: unknown;
}
export class CountSegmentInput {
  @ApiProperty(entity) entity!: string;
  @ApiProperty(filter()) filter!: unknown;
}
export class SegmentCount {
  @ApiProperty({ type: "integer", minimum: 0 }) count!: number;
}
export class SegmentCountResponse {
  @ApiProperty({ type: SegmentCount }) data!: SegmentCount;
}
export class SegmentSize {
  @ApiProperty(uuid) segmentId!: string;
  @ApiProperty({ type: "integer", minimum: 0, nullable: true }) count!: number | null;
}
export class SegmentCountListResponse {
  @ApiProperty({ type: [SegmentSize] }) data!: SegmentSize[];
}
