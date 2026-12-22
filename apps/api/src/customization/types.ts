import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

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

const entities = ["LEAD", "CONTACT", "COMPANY", "DEAL"];
const types = ["TEXT", "LONG_TEXT", "NUMBER", "MONEY", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT", "URL", "EMAIL", "PHONE"];
const fieldKey = { type: String, pattern: "^[a-z][a-z0-9_]{0,39}$" } as const;

export class CustomFieldView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: entities }) entity!: string;
  @ApiProperty(fieldKey) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) label!: string;
  @ApiProperty({ type: String, maxLength: 200, nullable: true }) helpText!: string | null;
  @ApiProperty({ type: String, enum: types }) type!: string;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 6, nullable: true }) numberScale!: number | null;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: "integer", minimum: 0 }) position!: number;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) optionSetId!: string | null;
  @ApiProperty({ type: [OptionView], nullable: true }) options!: OptionView[] | null;
}
export class CustomFieldListResponse {
  @ApiProperty({ type: [CustomFieldView] }) data!: CustomFieldView[];
}
export class CustomFieldResponse {
  @ApiProperty({ type: CustomFieldView }) data!: CustomFieldView;
}
export class CreateCustomFieldInput {
  @ApiProperty({ type: String, enum: entities }) entity!: string;
  @ApiProperty(fieldKey) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) label!: string;
  @ApiProperty({ type: String, enum: types }) type!: string;
  @ApiProperty({ type: String, maxLength: 200, nullable: true, required: false }) helpText?: string | null;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 6, required: false }) numberScale?: number;
  @ApiProperty({ type: [AddOptionInput], minItems: 1, maxItems: 100, required: false }) options?: AddOptionInput[];
}
export class UpdateCustomFieldInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60, required: false }) label?: string;
  @ApiProperty({ type: String, maxLength: 200, nullable: true, required: false }) helpText?: string | null;
  @ApiProperty({ type: Boolean, required: false }) required?: boolean;
}
export class ReorderCustomFieldsInput {
  @ApiProperty({ type: String, enum: entities }) entity!: string;
  @ApiProperty({ type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 100 }) fieldIds!: string[];
}

/** `customFields` on the owners' records: values by field key (BR-CFG-007). */
export const customFieldsView: ApiPropertyOptions = {
  type: "object",
  description: "Custom values by field key: text, decimal and date strings, booleans, or lists of option keys.",
  additionalProperties: { oneOf: [{ type: "string" }, { type: "boolean" }, { type: "array", items: { type: "string" } }] },
};
/** `customFields` on the owners' create and update operations: values by field key; null clears one. */
export const customFieldsWrite: ApiPropertyOptions = {
  type: "object",
  maxProperties: 100,
  description: "Custom values by field key; null clears a value. Each value is checked against its field's type.",
  additionalProperties: true,
};

const tagColors = ["GRAY", "BLUE", "TEAL", "GREEN", "AMBER", "RED", "PURPLE", "PINK"];
export class TagView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, enum: tagColors }) color!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: "integer", minimum: 0, nullable: true, description: "Records carrying the tag; null unless the caller may manage tags." })
  records!: number | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class TagListResponse {
  @ApiProperty({ type: [TagView] }) data!: TagView[];
}
export class TagResponse {
  @ApiProperty({ type: TagView }) data!: TagView;
}
export class CreateTagInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 40 }) name!: string;
  @ApiProperty({ type: String, enum: tagColors }) color!: string;
}
export class UpdateTagInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 40, required: false }) name?: string;
  @ApiProperty({ type: String, enum: tagColors, required: false }) color?: string;
}

/** `tagIds` on the owners' records: the record's tags, each once (BR-CFG-009). */
export const tagIdsView: ApiPropertyOptions = { type: "array", items: { type: "string", format: "uuid" }, maxItems: 20 };
/** `tagIds` on the owners' create and update operations: the record's whole new set of tags. */
export const tagIdsWrite: ApiPropertyOptions = {
  type: "array",
  items: { type: "string", format: "uuid" },
  maxItems: 20,
  uniqueItems: true,
  description: "The record's whole set of tags, each once. New ones must be active; ones the record has may stay.",
};
