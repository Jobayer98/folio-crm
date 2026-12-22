import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const key = { type: String, pattern: "^[A-Z0-9_]{1,40}$" } as const;

export class OptionView {
  @ApiProperty(key) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) label!: string;
  @ApiProperty({ type: "integer", minimum: 0 }) position!: number;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OptionSetView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["SYSTEM", "FIELD"] }) kind!: string;
  @ApiProperty({ type: String, enum: ["LEAD_SOURCE", "LIFECYCLE_STAGE"], nullable: true }) purpose!: string | null;
  @ApiProperty({ type: [OptionView] }) options!: OptionView[];
}
export class OptionSetListResponse {
  @ApiProperty({ type: [OptionSetView] }) data!: OptionSetView[];
}
export class OptionSetResponse {
  @ApiProperty({ type: OptionSetView }) data!: OptionSetView;
}
export class AddOptionInput {
  @ApiProperty(key) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) label!: string;
}
export class UpdateOptionInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) label!: string;
}
export class ReorderOptionsInput {
  @ApiProperty({ type: "array", items: { type: "string", pattern: "^[A-Z0-9_]{1,40}$" }, minItems: 1, maxItems: 100 }) keys!: string[];
}
export class OptionVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}
