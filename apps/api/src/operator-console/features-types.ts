import {
  operatorFlagEnvironments, operatorFlagKeyPattern, operatorFlagVerdicts, operatorModuleAvailabilities, operatorPlanModules, type OperatorFlagEnvironment, type OperatorFlagVerdict, type OperatorModuleAvailability, type OperatorPlanModule,
} from "@folio/contracts/operator-console";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const version = { type: "integer", minimum: 1 } as const;
const reason = { type: String, minLength: 10, maxLength: 500 } as const;
const rollout = { type: "integer", minimum: 0, maximum: 100, multipleOf: 5 } as const;
const moduleKey = { type: String, enum: [...operatorPlanModules] };
const availability = { type: String, enum: [...operatorModuleAvailabilities] };
const environment = { type: String, enum: [...operatorFlagEnvironments] };
const flagKey = { type: String, pattern: operatorFlagKeyPattern } as const;
const facts = { type: "object", additionalProperties: true, nullable: true } as const;

/** A successful change; the operator log has everything about it. */
export class OperatorFeatureHistoryEntry {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(dateTime) occurredAt!: string;
  @ApiProperty({ type: String }) operatorName!: string;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty(facts) before!: Record<string, unknown> | null;
  @ApiProperty(facts) after!: Record<string, unknown> | null;
  /** For a change about one business. */
  @ApiProperty({ type: String, nullable: true }) businessName!: string | null;
}

export class OperatorModulePlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorModule {
  @ApiProperty(moduleKey) key!: OperatorPlanModule;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ ...moduleKey, isArray: true }) requires!: OperatorPlanModule[];
  /** Whether this release has it; what is not built stays planned. */
  @ApiProperty({ type: Boolean }) built!: boolean;
  @ApiProperty(availability) availability!: OperatorModuleAvailability;
  @ApiProperty({ type: [OperatorModulePlan] }) plans!: OperatorModulePlan[];
  /** Active businesses that can use it now. */
  @ApiProperty(count) businesses!: number;
  @ApiProperty(count) flags!: number;
  @ApiProperty({ ...dateTime, nullable: true }) changedAt!: string | null;
  @ApiProperty(count) version!: number;
}
export class OperatorModuleListResponse {
  @ApiProperty({ type: [OperatorModule] }) data!: OperatorModule[];
}
export class OperatorModuleFlag {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(flagKey) key!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ type: Boolean }) productionOn!: boolean;
  @ApiProperty(rollout) productionRollout!: number;
}
export class OperatorModuleDetail extends OperatorModule {
  @ApiProperty({ type: [OperatorModuleFlag] }) flagList!: OperatorModuleFlag[];
  @ApiProperty({ type: [OperatorFeatureHistoryEntry] }) history!: OperatorFeatureHistoryEntry[];
}
export class OperatorModuleResponse {
  @ApiProperty({ type: OperatorModuleDetail }) data!: OperatorModuleDetail;
}
export class OperatorModuleAvailabilityInput {
  @ApiProperty({ ...count, description: "0 while nobody has changed the module." }) version!: number;
  @ApiProperty(availability) availability!: OperatorModuleAvailability;
  @ApiProperty(reason) reason!: string;
}

export class OperatorFlagStage {
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty(rollout) rollout!: number;
}
export class OperatorFlag {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(flagKey) key!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(moduleKey) module!: OperatorPlanModule;
  @ApiProperty({ type: String }) moduleName!: string;
  @ApiProperty({ type: String }) description!: string;
  /** The global switch. */
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ type: OperatorFlagStage }) production!: OperatorFlagStage;
  @ApiProperty({ type: OperatorFlagStage }) staging!: OperatorFlagStage;
  @ApiProperty(count) targets!: number;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty(version) version!: number;
}
export class OperatorFlagListResponse {
  @ApiProperty({ type: [OperatorFlag] }) data!: OperatorFlag[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorFlagTarget {
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty({ type: String }) name!: string;
  /** Always on, or always off. */
  @ApiProperty({ type: Boolean }) included!: boolean;
  @ApiProperty(dateTime) createdAt!: string;
}
/** Active businesses with the feature in each environment. */
export class OperatorFlagReach {
  @ApiProperty(count) production!: number;
  @ApiProperty(count) staging!: number;
  /** Those whose plan and the module's availability allow it at all. */
  @ApiProperty(count) eligible!: number;
  @ApiProperty(count) active!: number;
}
export class OperatorFlagDetail extends OperatorFlag {
  @ApiProperty(availability) moduleAvailability!: OperatorModuleAvailability;
  /** Which environment this server is. */
  @ApiProperty(environment) environment!: OperatorFlagEnvironment;
  @ApiProperty({ type: OperatorFlagReach }) reach!: OperatorFlagReach;
  @ApiProperty({ type: [OperatorFlagTarget] }) targetList!: OperatorFlagTarget[];
  @ApiProperty({ type: [OperatorFeatureHistoryEntry] }) history!: OperatorFeatureHistoryEntry[];
}
export class OperatorFlagResponse {
  @ApiProperty({ type: OperatorFlagDetail }) data!: OperatorFlagDetail;
}
export class OperatorFlagInput {
  @ApiProperty(flagKey) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) name!: string;
  @ApiProperty(moduleKey) module!: OperatorPlanModule;
  @ApiProperty({ type: String, minLength: 1, maxLength: 160 }) description!: string;
}
export class OperatorFlagSwitchInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty(reason) reason!: string;
}
export class OperatorFlagRolloutInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(rollout) rollout!: number;
  @ApiProperty(reason) reason!: string;
}
export class OperatorFlagTargetInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty({ type: Boolean, description: "True for always on, false for always off." }) included!: boolean;
  @ApiProperty(reason) reason!: string;
}
export class OperatorFlagTargetRemovalInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(reason) reason!: string;
}
export class OperatorFlagPreviewInput {
  @ApiProperty({ type: String, enum: ["GLOBAL", "ENVIRONMENT", "ROLLOUT", "ADD_TARGET", "REMOVE_TARGET"] }) kind!: string;
  @ApiPropertyOptional(environment) environment?: OperatorFlagEnvironment;
  @ApiPropertyOptional({ type: Boolean }) enabled?: boolean;
  @ApiPropertyOptional(rollout) rollout?: number;
  @ApiPropertyOptional(uuid) businessId?: string;
  @ApiPropertyOptional({ type: Boolean }) included?: boolean;
}
export class OperatorFlagEffect {
  @ApiProperty(count) before!: number;
  @ApiProperty(count) after!: number;
  @ApiProperty(count) gain!: number;
  @ApiProperty(count) lose!: number;
}
export class OperatorFlagPreviewResult {
  @ApiProperty({ type: OperatorFlagEffect }) production!: OperatorFlagEffect;
  @ApiProperty({ type: OperatorFlagEffect }) staging!: OperatorFlagEffect;
  @ApiProperty(count) eligible!: number;
  @ApiProperty(count) active!: number;
}
export class OperatorFlagPreviewResponse {
  @ApiProperty({ type: OperatorFlagPreviewResult }) data!: OperatorFlagPreviewResult;
}
export class OperatorFlagCheck {
  @ApiProperty(uuid) businessId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(environment) environment!: OperatorFlagEnvironment;
  @ApiProperty({ type: Boolean }) on!: boolean;
  /** The first step that decides. */
  @ApiProperty({ type: String, enum: [...operatorFlagVerdicts] }) verdict!: OperatorFlagVerdict;
  /** Where the business is in the rollout: it has the feature once the percentage is above this. */
  @ApiProperty({ type: "integer", minimum: 0, maximum: 99 }) place!: number;
}
export class OperatorFlagCheckResponse {
  @ApiProperty({ type: OperatorFlagCheck }) data!: OperatorFlagCheck;
}
