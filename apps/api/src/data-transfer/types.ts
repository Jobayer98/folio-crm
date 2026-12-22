import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const count = { type: "integer", minimum: 0, maximum: 10000 } as const;
const instant = { type: String, format: "date-time", nullable: true } as const;
const entities = ["COMPANY", "CONTACT", "LEAD"];
const statuses = ["UPLOADED", "MAPPED", "VALIDATING", "VALIDATED", "COMMITTING", "COMPLETED", "FAILED", "CANCELLED"];
const fieldKey = { type: String, minLength: 1, maxLength: 100 } as const;

export class ImportField {
  @ApiProperty(fieldKey) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) label!: string;
  @ApiProperty({ type: Boolean }) required!: boolean;
}
export class ImportFieldGroup {
  @ApiProperty({ type: "array", items: { type: "string", minLength: 1, maxLength: 100 }, minItems: 2 }) fields!: string[];
  @ApiProperty({ type: String }) message!: string;
}
export class ImportColumnMapping {
  @ApiProperty({ type: "integer", minimum: 0, maximum: 99 }) index!: number;
  @ApiProperty({ ...fieldKey, nullable: true }) field!: string | null;
}
export class ImportMappingView {
  @ApiProperty({ type: [ImportColumnMapping], maxItems: 100 }) columns!: ImportColumnMapping[];
  @ApiProperty({ ...uuid, nullable: true }) defaultOwnerMembershipId!: string | null;
  @ApiProperty({ type: Boolean }) createMissingCompanies!: boolean;
}
export class ImportCreator {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class ImportSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: entities }) entity!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 255 }) fileName!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 10000 }) rowCount!: number;
  @ApiProperty(count) readyCount!: number;
  @ApiProperty(count) duplicateCount!: number;
  @ApiProperty(count) errorCount!: number;
  @ApiProperty(count) createdCount!: number;
  @ApiProperty({ type: String, nullable: true }) failureCode!: string | null;
  @ApiProperty({ type: ImportCreator }) createdBy!: ImportCreator;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty(instant) finishedAt!: string | null;
}
export class ImportJobView extends ImportSummary {
  @ApiProperty({ type: "array", items: { type: "string", maxLength: 10000 }, minItems: 1, maxItems: 100 }) headers!: string[];
  @ApiProperty({
    type: "array",
    maxItems: 5,
    description: "The first rows of the file, until its staged cells are purged.",
    items: { type: "array", items: { type: "string", maxLength: 10000 }, maxItems: 100 },
  })
  sampleRows!: string[][];
  @ApiProperty({ type: [ImportField] }) fields!: ImportField[];
  @ApiProperty({ type: [ImportFieldGroup] }) groups!: ImportFieldGroup[];
  @ApiProperty({ type: ImportMappingView, description: "Each column matched to a field by its name, when one matches." })
  suggestedMapping!: ImportMappingView;
  @ApiProperty({
    type: "object",
    nullable: true,
    description: "Null until a mapping is saved.",
    selfRequired: true,
    required: ["columns", "defaultOwnerMembershipId", "createMissingCompanies"],
    properties: {
      columns: { type: "array", maxItems: 100, items: { $ref: "#/components/schemas/ImportColumnMapping" } },
      defaultOwnerMembershipId: { type: "string", format: "uuid", nullable: true },
      createMissingCompanies: { type: "boolean" },
    },
  })
  mapping!: ImportMappingView | null;
  @ApiProperty(instant) cellsPurgedAt!: string | null;
}
export class ImportJobResponse {
  @ApiProperty({ type: ImportJobView }) data!: ImportJobView;
}
export class ImportListResponse {
  @ApiProperty({ type: [ImportSummary] }) data!: ImportSummary[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class CreateImportForm {
  @ApiProperty({ type: String, enum: entities }) entity!: string;
  @ApiProperty({ type: String, format: "binary", description: "A UTF-8 CSV file of at most 5 MiB with a header row." }) file!: string;
}
export class SaveImportMappingInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: [ImportColumnMapping], maxItems: 100 }) columns!: ImportColumnMapping[];
  @ApiPropertyOptional({ ...uuid, nullable: true }) defaultOwnerMembershipId?: string | null;
  @ApiPropertyOptional({ type: Boolean }) createMissingCompanies?: boolean;
}
export class ImportVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}
