import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { fieldTypes, filterLimits, filterOperators, searchLimits } from "@folio/contracts/analytics";

const text = { type: String } as const;

export class FieldOption {
  @ApiProperty(text) value!: string;
  @ApiProperty(text) label!: string;
}
export class FieldDescriptor {
  @ApiProperty(text) key!: string;
  @ApiProperty(text) label!: string;
  @ApiProperty({ type: String, enum: [...fieldTypes] }) type!: string;
  @ApiProperty({ type: String, enum: ["COLUMN", "CUSTOM"] }) source!: string;
  @ApiProperty({ type: [String], enum: [...filterOperators], minItems: 1 }) operators!: string[];
  @ApiProperty({ type: Boolean }) filterable!: boolean;
  @ApiProperty({ type: Boolean }) sortable!: boolean;
  @ApiPropertyOptional({ type: [FieldOption] }) options?: FieldOption[];
  @ApiPropertyOptional({ type: String, enum: ["company", "pipeline", "stage"] }) reference?: string;
}
export class FieldDescriptorsResponse {
  @ApiProperty({ type: [FieldDescriptor] }) data!: FieldDescriptor[];
}

export class FilterLeaf {
  @ApiProperty({ type: String, maxLength: 64 }) field!: string;
  @ApiProperty({ type: String, enum: [...filterOperators] }) operator!: string;
  @ApiProperty({
    oneOf: [{ type: "string", maxLength: 254 }, { type: "boolean" }, { type: "array", minItems: 1, maxItems: filterLimits.inValues, items: { type: "string", maxLength: 254 } }],
  })
  value!: string | boolean | string[];
}
const op = { type: String, enum: ["and", "or"] } as const;
const children = (...names: string[]) =>
  ({ type: "array", minItems: 1, items: { oneOf: names.map((name) => ({ $ref: `#/components/schemas/${name}` })) } }) as const;
export class FilterInnerGroup {
  @ApiProperty(op) op!: string;
  @ApiProperty({ type: "array", minItems: 1, items: { $ref: "#/components/schemas/FilterLeaf" } }) children!: FilterLeaf[];
}
export class FilterMiddleGroup {
  @ApiProperty(op) op!: string;
  @ApiProperty(children("FilterLeaf", "FilterInnerGroup")) children!: unknown[];
}
export class FilterGroup {
  @ApiProperty(op) op!: string;
  @ApiProperty(children("FilterLeaf", "FilterMiddleGroup")) children!: unknown[];
}
export class SortKey {
  @ApiProperty({ type: String, maxLength: 64 }) field!: string;
  @ApiProperty({ type: String, enum: ["asc", "desc"] }) direction!: string;
}
export class RecordQueryInput {
  @ApiPropertyOptional({ type: FilterGroup }) filter?: FilterGroup;
  @ApiPropertyOptional({ type: [SortKey], maxItems: filterLimits.sorts }) sort?: SortKey[];
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: filterLimits.pageSize, default: 25 }) limit?: number;
  @ApiPropertyOptional({ type: String, maxLength: 8192 }) cursor?: string;
  @ApiPropertyOptional({ type: "integer", minimum: 1, maximum: 10000 }) page?: number;
  @ApiPropertyOptional({ type: String, enum: ["false", "true", "all"], default: "false" }) archived?: string;
  @ApiPropertyOptional({ type: String, minLength: 1, maxLength: 100 }) q?: string;
  @ApiPropertyOptional({ type: String, format: "uuid", description: "A saved view to apply: its filter joins `filter` with AND; its sort applies when `sort` is empty." })
  viewId?: string;
}

export class SearchInput {
  @ApiProperty({ type: String, minLength: searchLimits.minLength, maxLength: searchLimits.maxLength }) q!: string;
}
export class SearchResult {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty(text) title!: string;
  @ApiProperty({ type: String, nullable: true }) detail!: string | null;
}
const hits = { type: () => SearchResult, isArray: true, maxItems: searchLimits.perType } as const;
export class SearchResults {
  @ApiProperty(hits) leads!: SearchResult[];
  @ApiProperty(hits) contacts!: SearchResult[];
  @ApiProperty(hits) companies!: SearchResult[];
  @ApiProperty(hits) deals!: SearchResult[];
  @ApiProperty(hits) conversations!: SearchResult[];
}
export class SearchResponse {
  @ApiProperty({ type: SearchResults }) data!: SearchResults;
}
