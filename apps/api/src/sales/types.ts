import { stageCategories } from "@folio/contracts/sales";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { AppliedView, customFieldsView, customFieldsWrite, tagIdsView, tagIdsWrite } from "../customization/public.js";

// Swagger mirrors of docs/openapi/modules/sales/schemas.yaml for the migration bridge (pnpm api:check).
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

// Deals.
const amountOut = { type: String, pattern: String.raw`^(0|[1-9][0-9]{0,15})\.[0-9]{2}$` };
const amountIn = { type: String, pattern: String.raw`^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$` };
const nullableUuid = { type: String, format: "uuid", nullable: true } as const;
const nullableDate = { type: String, format: "date", nullable: true } as const;
const label = { type: String, nullable: true, maxLength: 100 } as const;
const title = { type: String, minLength: 1, maxLength: 200 } as const;

export class DealStage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty(category) category!: string;
  @ApiProperty(probability) probability!: number;
  @ApiProperty({ type: Boolean }) archived!: boolean;
}
export class DealPipeline {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
}
/** A nullable object, declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const nullableObject = (required: string[], properties: Record<string, object>) =>
  ({ type: "object", nullable: true, required, properties, selfRequired: true }) as const;
const bool = { type: "boolean" } as const;
const dealCompany = nullableObject(["id", "name", "restricted", "archived"], {
  id: { type: "string", format: "uuid" },
  name: { type: "string", nullable: true, maxLength: 200 },
  restricted: bool,
  archived: bool,
});
const fromStage = nullableObject(["id", "name", "archived"], {
  id: { type: "string", format: "uuid" },
  name: { type: "string", minLength: 1, maxLength: 100 },
  archived: bool,
});
const historyActor = nullableObject(["membershipId", "name"], {
  membershipId: { type: "string", format: "uuid" },
  name: { type: "string", nullable: true, maxLength: 200 },
});
export interface DealCompany {
  id: string;
  name: string | null;
  restricted: boolean;
  archived: boolean;
}
export class DealContact {
  @ApiProperty(uuid) contactId!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 401 }) name!: string | null;
  @ApiProperty({ type: Boolean }) restricted!: boolean;
  @ApiProperty({ type: Boolean }) archived!: boolean;
  @ApiProperty({ type: Boolean }) isPrimary!: boolean;
  @ApiProperty(label) relationshipLabel!: string | null;
}
export class Deal {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(title) title!: string;
  @ApiProperty(amountOut) amount!: string;
  @ApiProperty({ ...amountOut, nullable: true }) closingAmount!: string | null;
  @ApiProperty({ type: DealPipeline }) pipeline!: DealPipeline;
  @ApiProperty({ type: DealStage }) stage!: DealStage;
  @ApiProperty(dealCompany) company!: DealCompany | null;
  @ApiProperty({ type: [DealContact], maxItems: 50 }) contacts!: DealContact[];
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty(nullableDate) expectedCloseDate!: string | null;
  @ApiProperty(customFieldsView) customFields!: Record<string, unknown>;
  @ApiProperty(tagIdsView) tagIds!: string[];
  @ApiProperty(nullableInstant) closedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) lostReason!: string | null;
  @ApiProperty(nullableInstant) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class DealResponse {
  @ApiProperty({ type: Deal }) data!: Deal;
}
export class DealListResponse {
  @ApiProperty({ type: [Deal], maxItems: 100 }) data!: Deal[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
  @ApiProperty({ type: AppliedView, required: false, description: "The saved view a query applied (`viewId`)." }) view?: AppliedView;
}
export class DealContactInput {
  @ApiProperty(uuid) contactId!: string;
  @ApiProperty({ type: Boolean }) isPrimary!: boolean;
  @ApiPropertyOptional(label) relationshipLabel?: string | null;
}
export class CreateDealInput {
  @ApiProperty(title) title!: string;
  @ApiProperty(amountIn) amount!: string;
  @ApiProperty(uuid) pipelineId!: string;
  @ApiProperty(uuid) stageId!: string;
  @ApiPropertyOptional(nullableUuid) companyId?: string | null;
  @ApiPropertyOptional({ type: [DealContactInput], maxItems: 50 }) contacts?: DealContactInput[];
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
  @ApiPropertyOptional(nullableDate) expectedCloseDate?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
}
export class UpdateDealInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(title) title?: string;
  @ApiPropertyOptional(amountIn) amount?: string;
  @ApiPropertyOptional(nullableUuid) companyId?: string | null;
  @ApiPropertyOptional(nullableDate) expectedCloseDate?: string | null;
  @ApiPropertyOptional(customFieldsWrite) customFields?: Record<string, unknown>;
  @ApiPropertyOptional(tagIdsWrite) tagIds?: string[];
  @ApiPropertyOptional(nullableUuid) ownerMembershipId?: string | null;
}
export class PutDealContactInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: Boolean }) isPrimary!: boolean;
  @ApiPropertyOptional(label) relationshipLabel?: string | null;
}
export class RestoreDealInput {
  @ApiProperty(version) expectedVersion!: number;
}
/** `moveDeal`: closingAmount for a Won or Lost target only; lostReason required for a Lost target. */
export class MoveDealInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(uuid) targetStageId!: string;
  @ApiPropertyOptional(amountIn) closingAmount?: string;
  @ApiPropertyOptional({ type: String, minLength: 1, maxLength: 500 }) lostReason?: string;
  @ApiPropertyOptional(uuid) afterDealId?: string;
  @ApiPropertyOptional(uuid) beforeDealId?: string;
}
/** `reorderDeal`: the cards above and below the new place; at least one. */
export class ReorderDealInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(uuid) afterDealId?: string;
  @ApiPropertyOptional(uuid) beforeDealId?: string;
}
/** `reopenDeal`: an active Open stage of the deal's pipeline. */
export class ReopenDealInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(uuid) targetStageId!: string;
}
export class HistoryStage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ type: Boolean }) archived!: boolean;
}
export interface HistoryActor {
  membershipId: string;
  name: string | null;
}
export class DealHistoryEntry {
  @ApiProperty({ type: "integer", minimum: 1 }) sequence!: number;
  @ApiProperty({ type: String, enum: ["CREATED", "AMOUNT_CHANGED", "STAGE_CHANGED", "WON", "LOST", "REOPENED"] }) kind!: string;
  @ApiProperty(fromStage) fromStage!: HistoryStage | null;
  @ApiProperty({ type: HistoryStage }) toStage!: HistoryStage;
  @ApiProperty(category) toCategory!: string;
  @ApiProperty(probability) toProbability!: number;
  @ApiProperty({ type: String }) amount!: string;
  @ApiProperty({ type: String, nullable: true }) previousAmount!: string | null;
  @ApiProperty({ type: String, nullable: true }) closingAmount!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) lostReason!: string | null;
  @ApiProperty(historyActor) changedBy!: HistoryActor | null;
  @ApiProperty(instant) changedAt!: string;
}
export class DealHistoryResponse {
  @ApiProperty({ type: [DealHistoryEntry], maxItems: 100 }) data!: DealHistoryEntry[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

// The board.
export class BoardDeal {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(title) title!: string;
  @ApiProperty(amountOut) amount!: string;
  @ApiProperty({ ...amountOut, nullable: true }) closingAmount!: string | null;
  @ApiProperty({ type: HistoryStage }) stage!: HistoryStage;
  @ApiProperty(nullableUuid) ownerMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) ownerName!: string | null;
  @ApiProperty(nullableDate) expectedCloseDate!: string | null;
  @ApiProperty(nullableInstant) closedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class BoardColumn {
  @ApiProperty({ type: String, minLength: 3, maxLength: 36 }) key!: string;
  @ApiProperty(category) category!: string;
  @ApiProperty(nullableUuid) stageId!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) count!: number;
  @ApiProperty({ type: String, pattern: String.raw`^(0|[1-9][0-9]*)\.[0-9]{2}$` }) total!: string;
  @ApiProperty({ type: [BoardDeal], maxItems: 100 }) deals!: BoardDeal[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class Board {
  @ApiProperty(uuid) pipelineId!: string;
  @ApiProperty({ type: [BoardColumn], maxItems: 32 }) columns!: BoardColumn[];
}
export class BoardResponse {
  @ApiProperty({ type: Board }) data!: Board;
}
