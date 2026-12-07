import { stageCategories } from "@folio/contracts/sales";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/sales/schemas.yaml for the D13 migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/sales, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
const nullableInstant = { type: String, format: "date-time", nullable: true } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const name = { type: String, minLength: 1, maxLength: 100 } as const;
const category = { type: String, enum: [...stageCategories] } as const;
const probability = { type: "integer", minimum: 0, maximum: 100 } as const;
const position = { type: "integer", minimum: 1, maximum: 30 } as const;

export class Stage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(category) category!: string;
  @ApiProperty(probability) probability!: number;
  @ApiProperty({ type: "integer", minimum: 1 }) position!: number;
  @ApiProperty(nullableInstant) archivedAt!: string | null;
}
export class Pipeline {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(nullableInstant) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: [Stage] }) stages!: Stage[];
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class PipelineResponse {
  @ApiProperty({ type: Pipeline }) data!: Pipeline;
}
export class PipelineListResponse {
  @ApiProperty({ type: [Pipeline], maxItems: 1000 }) data!: Pipeline[];
}
export class StageInput {
  @ApiProperty(name) name!: string;
  @ApiProperty(category) category!: string;
  @ApiProperty(probability) probability!: number;
}
export class CreatePipelineInput {
  @ApiProperty(name) name!: string;
  @ApiProperty({ type: [StageInput], minItems: 3, maxItems: 30 }) stages!: StageInput[];
}
export class UpdatePipelineInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(name) name!: string;
}
export class RestorePipelineInput {
  @ApiProperty(version) expectedVersion!: number;
}
export class CreateStageInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(name) name!: string;
  @ApiProperty(category) category!: string;
  @ApiProperty(probability) probability!: number;
  @ApiPropertyOptional(position) position?: number;
}
export class UpdateStageInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(name) name?: string;
  @ApiPropertyOptional(probability) probability?: number;
  @ApiPropertyOptional(position) position?: number;
}
export class RestoreStageInput {
  @ApiProperty(version) expectedVersion!: number;
}
