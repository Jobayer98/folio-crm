import { scoringLimits, scoringModelStatuses } from "@folio/contracts/scoring";
import { ApiProperty } from "@nestjs/swagger";

// Swagger mirrors of the scoring schemas in docs/openapi/modules/leads/schemas.yaml. Runtime validation is
// `checkScoringModel` in @folio/contracts/scoring.
const instant = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const count = { type: "integer", minimum: 0 } as const;
const label = { type: String, minLength: 1, maxLength: scoringLimits.labelLength } as const;
const points = { type: "integer", minimum: -scoringLimits.points, maximum: scoringLimits.points } as const;
const bandName = { type: String, minLength: 1, maxLength: scoringLimits.bandNameLength } as const;
const score = { type: "integer", minimum: -scoringLimits.score, maximum: scoringLimits.score } as const;
const condition = { type: "object", additionalProperties: true } as const;

export class ScoreReason {
  @ApiProperty({ type: "integer", minimum: 0, maximum: scoringLimits.rules - 1 }) rule!: number;
  @ApiProperty(label) label!: string;
  @ApiProperty(points) points!: number;
}
export class ScoringBand {
  @ApiProperty(bandName) name!: string;
  @ApiProperty(score) minimum!: number;
}
export class ScoringRuleInput {
  @ApiProperty(label) label!: string;
  @ApiProperty(points) points!: number;
  @ApiProperty(condition) condition!: Record<string, unknown>;
}
export class ScoringRule extends ScoringRuleInput {
  @ApiProperty({ type: String, nullable: true }) problem!: string | null;
}
export class ScoringModel {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: String, enum: [...scoringModelStatuses] }) status!: string;
  @ApiProperty({ type: [ScoringRule], maxItems: scoringLimits.rules }) rules!: ScoringRule[];
  @ApiProperty({ type: [ScoringBand], maxItems: scoringLimits.bands }) bands!: ScoringBand[];
  @ApiProperty({ type: Boolean }) needsAttention!: boolean;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty({ type: String }) createdByName!: string;
  @ApiProperty({ ...instant, nullable: true }) activatedAt!: string | null;
  @ApiProperty({
    type: "object",
    nullable: true,
    selfRequired: true,
    required: ["done", "scored", "total"],
    properties: { done: { type: "boolean" }, scored: count, total: count },
  })
  rescoring!: { done: boolean; scored: number; total: number } | null;
}
export class ScoringModelState {
  @ApiProperty(count) latestVersion!: number;
  @ApiProperty({ type: [ScoringModel], maxItems: 2 }) models!: ScoringModel[];
}
export class ScoringModelStateResponse {
  @ApiProperty({ type: ScoringModelState }) data!: ScoringModelState;
}
export class ScoringModelResponse {
  @ApiProperty({ type: ScoringModel }) data!: ScoringModel;
}
export class ScoringModelVersionListResponse {
  @ApiProperty({ type: [ScoringModel] }) data!: ScoringModel[];
  @ApiProperty({ type: "integer", minimum: 1, nullable: true }) nextBefore!: number | null;
}
export class SaveScoringModelInput {
  @ApiProperty({ type: "integer", minimum: 0, maximum: 2147483647 }) expectedVersion!: number;
  @ApiProperty({ type: [ScoringRuleInput], minItems: 1, maxItems: scoringLimits.rules }) rules!: ScoringRuleInput[];
  @ApiProperty({ type: [ScoringBand], minItems: 1, maxItems: scoringLimits.bands }) bands!: ScoringBand[];
}
export class TestScoringModelInput {
  @ApiProperty({ type: [ScoringRuleInput], minItems: 1, maxItems: scoringLimits.rules }) rules!: ScoringRuleInput[];
  @ApiProperty({ type: [ScoringBand], minItems: 1, maxItems: scoringLimits.bands }) bands!: ScoringBand[];
  @ApiProperty({ type: String, format: "uuid" }) leadId!: string;
}
export class LeadScore {
  @ApiProperty(score) score!: number;
  @ApiProperty({ ...bandName, nullable: true }) band!: string | null;
  @ApiProperty({ type: [ScoreReason], maxItems: scoringLimits.rules }) breakdown!: ScoreReason[];
}
export class LeadScoreResponse {
  @ApiProperty({ type: LeadScore }) data!: LeadScore;
}
