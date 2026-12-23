import { dryRunOutcomes, automationLimits, automationPauseReasons, automationRuleStatuses, automationRunStatuses, ruleActions, ruleEntities, ruleTriggers } from "@folio/contracts/automation";
import { routingLimits, routingOutcomes, routingStrategies } from "@folio/contracts/routing";
import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/automation/schemas.yaml. Runtime validation is in @folio/contracts/automation.
const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const count = { type: "integer", minimum: 0 } as const;
const name = { type: String, minLength: 1, maxLength: automationLimits.nameLength } as const;
const object = { type: "object", additionalProperties: true } as const;
const steps = { type: "array", items: { type: "object", additionalProperties: true }, minItems: 1, maxItems: automationLimits.steps } as const;
const ceiling = { type: "array", items: { type: "string", maxLength: 64 }, minItems: 1, maxItems: 50 } as const;
const recordTypes = { type: "array" as const, items: { type: "string", enum: [...ruleEntities] as string[] } };

export class AutomationRule {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ type: String, enum: [...automationRuleStatuses] }) status!: string;
  @ApiProperty({ type: String, enum: [...automationPauseReasons], nullable: true }) pauseReason!: string | null;
  @ApiProperty(version) currentVersion!: number;
  @ApiProperty(object) trigger!: Record<string, unknown>;
  @ApiProperty({ ...object, nullable: true }) condition!: Record<string, unknown> | null;
  @ApiProperty(steps) steps!: Array<Record<string, unknown>>;
  @ApiProperty(ceiling) ceiling!: string[];
  @ApiProperty(uuid) authorMembershipId!: string;
  @ApiProperty({ type: String }) authorName!: string;
  @ApiProperty(count) runsLastDay!: number;
  @ApiProperty(count) failuresLastDay!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
  @ApiProperty(version) version!: number;
}
export class AutomationRuleResponse {
  @ApiProperty({ type: AutomationRule }) data!: AutomationRule;
}
export class AutomationRuleListResponse {
  @ApiProperty({ type: [AutomationRule] }) data!: AutomationRule[];
}
export class CreateAutomationRuleInput {
  @ApiProperty(name) name!: string;
  @ApiProperty(object) trigger!: Record<string, unknown>;
  @ApiProperty({ ...object, nullable: true, selfRequired: false }) condition?: Record<string, unknown> | null;
  @ApiProperty(steps) steps!: Array<Record<string, unknown>>;
  @ApiProperty(ceiling) ceiling!: string[];
}
export class SaveAutomationRuleInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ ...name, required: false }) name?: string;
  @ApiProperty(object) trigger!: Record<string, unknown>;
  @ApiProperty({ ...object, nullable: true, selfRequired: false }) condition?: Record<string, unknown> | null;
  @ApiProperty(steps) steps!: Array<Record<string, unknown>>;
  @ApiProperty(ceiling) ceiling!: string[];
}
export class DryRunAutomationRuleInput {
  @ApiProperty({ ...name, required: false }) name?: string;
  @ApiProperty(uuid) recordId!: string;
  @ApiProperty(object) trigger!: Record<string, unknown>;
  @ApiProperty({ ...object, nullable: true, selfRequired: false }) condition?: Record<string, unknown> | null;
  @ApiProperty(steps) steps!: Array<Record<string, unknown>>;
  @ApiProperty(ceiling) ceiling!: string[];
}
export class AutomationDryRunStep {
  @ApiProperty({ type: "integer", minimum: 0, maximum: automationLimits.steps - 1 }) index!: number;
  @ApiProperty({ type: String, enum: ruleActions.map((action) => action.kind) }) action!: string;
  @ApiProperty({ type: String, enum: [...dryRunOutcomes] }) outcome!: string;
  @ApiProperty({ type: String, nullable: true }) code!: string | null;
  @ApiProperty({ type: "array", items: { type: "string" } }) people!: string[];
  @ApiProperty({ ...instant, nullable: true }) dueAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) subject!: string | null;
  @ApiProperty({ type: String, nullable: true }) text!: string | null;
}
export class AutomationDryRun {
  @ApiProperty({ type: Boolean }) matches!: boolean;
  @ApiProperty({ type: String }) recordName!: string;
  @ApiProperty({ type: [AutomationDryRunStep], maxItems: automationLimits.steps }) steps!: AutomationDryRunStep[];
}
export class AutomationDryRunResponse {
  @ApiProperty({ type: AutomationDryRun }) data!: AutomationDryRun;
}
export class AutomationRuleVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}

export class AutomationRun {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) ruleId!: string;
  @ApiProperty(name) ruleName!: string;
  @ApiProperty(version) ruleVersion!: number;
  @ApiProperty({ type: String }) triggerKind!: string;
  @ApiProperty({ type: String, format: "date", nullable: true }) schedulePeriod!: string | null;
  @ApiProperty({ type: String, enum: [...ruleEntities] }) entity!: string;
  @ApiProperty(uuid) recordId!: string;
  @ApiProperty({ type: String, nullable: true }) recordName!: string | null;
  @ApiProperty({ type: String, enum: [...automationRunStatuses] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) refusalCode!: string | null;
  @ApiProperty(count) depth!: number;
  @ApiProperty({ ...uuid, nullable: true }) originRunId!: string | null;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty({ ...instant, nullable: true }) finishedAt!: string | null;
}
export class AutomationRunListResponse {
  @ApiProperty({ type: [AutomationRun] }) data!: AutomationRun[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class AutomationRunStep {
  @ApiProperty({ type: "integer", minimum: 0, maximum: automationLimits.steps - 1 }) index!: number;
  @ApiProperty({ type: String, enum: ruleActions.map((action) => action.kind) }) action!: string;
  @ApiProperty({ type: String, enum: ["SUCCEEDED", "FAILED", "NO_CHANGE", "NOT_RUN"] }) status!: string;
  @ApiProperty({ type: String, nullable: true }) code!: string | null;
  @ApiProperty({ ...uuid, nullable: true }) targetId!: string | null;
  @ApiProperty({ ...instant, nullable: true }) at!: string | null;
}
export class AutomationRunDetail extends AutomationRun {
  @ApiProperty({ type: [AutomationRunStep], maxItems: automationLimits.steps }) steps!: AutomationRunStep[];
}
export class AutomationRunResponse {
  @ApiProperty({ type: AutomationRunDetail }) data!: AutomationRunDetail;
}

export class AutomationChoice {
  @ApiProperty({ type: String }) value!: string;
  @ApiProperty({ type: String }) label!: string;
}
export class AutomationParameter {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: String, enum: ["text", "integer", "choice", "reference", "newOwner", "person", "people", "field", "value", "time", "dateField"] }) type!: string;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: String, enum: ["pipeline", "stage", "inbox", "captureSource", "tag", "member"], required: false }) reference?: string;
  @ApiProperty({ type: [AutomationChoice], required: false }) options?: AutomationChoice[];
  @ApiProperty({ type: "integer", required: false }) minimum?: number;
  @ApiProperty({ type: "integer", required: false }) maximum?: number;
  @ApiProperty({ type: "integer", required: false }) maxLength?: number;
  @ApiProperty({ type: Boolean, required: false }) multiline?: boolean;
  @ApiProperty({ type: Boolean, required: false }) mergeFields?: boolean;
}
export class AutomationTrigger {
  @ApiProperty({ type: String, enum: ruleTriggers.map((trigger) => trigger.kind) }) kind!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty(recordTypes) entities!: string[];
  @ApiProperty({ type: [AutomationParameter] }) parameters!: AutomationParameter[];
}
export class AutomationAction {
  @ApiProperty({ type: String, enum: ruleActions.map((action) => action.kind) }) kind!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty(recordTypes) entities!: string[];
  @ApiProperty({ type: [AutomationParameter] }) parameters!: AutomationParameter[];
}
export class AutomationCatalogue {
  @ApiProperty({ type: [AutomationTrigger] }) triggers!: AutomationTrigger[];
  @ApiProperty({ type: [AutomationAction] }) actions!: AutomationAction[];
  @ApiProperty({ type: "array", items: { type: "string" } }) permissions!: string[];
  @ApiProperty({ type: "array", items: { type: "string" } }) mergeFields!: string[];
}
export class AutomationCatalogueResponse {
  @ApiProperty({ type: AutomationCatalogue }) data!: AutomationCatalogue;
}

const available = "Active, with a role that can work on leads. Others are passed over.";
export class RoutingMember {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean, description: available }) available!: boolean;
}
export interface RoutingTeam {
  teamId: string;
  name: string | null;
}
// Objects that may be null are written out: the inner list names their own fields, and the property is always present.
const nullableMember = {
  type: "object",
  nullable: true,
  selfRequired: true,
  required: ["membershipId", "name", "available"],
  properties: {
    membershipId: { type: "string", format: "uuid" },
    name: { type: "string" },
    available: { type: "boolean", description: available },
  },
} as const satisfies ApiPropertyOptions;
const nullableTeam = {
  type: "object",
  nullable: true,
  selfRequired: true,
  required: ["teamId", "name"],
  properties: { teamId: { type: "string", format: "uuid" }, name: { type: "string", nullable: true, description: "Null when the team was deleted." } },
} as const satisfies ApiPropertyOptions;
export class RoutingRule {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ ...object, nullable: true }) condition!: Record<string, unknown> | null;
  @ApiProperty({ type: String, nullable: true, description: "Why the condition no longer works; the rule then matches no lead." }) conditionProblem!: string | null;
  @ApiProperty({ type: String, enum: [...routingStrategies] }) strategy!: string;
  @ApiProperty({ type: [RoutingMember], maxItems: routingLimits.members }) members!: RoutingMember[];
  @ApiProperty(nullableTeam) team!: RoutingTeam | null;
  @ApiProperty(nullableMember) fallback!: RoutingMember | null;
  @ApiProperty({ type: Boolean }) active!: boolean;
}
export class RoutingRules {
  @ApiProperty(version) version!: number;
  @ApiProperty({ ...nullableMember, description: "Who gets a lead that no rule places; null for nobody." }) fallback!: RoutingMember | null;
  @ApiProperty({ type: [RoutingRule], maxItems: routingLimits.rules }) rules!: RoutingRule[];
}
export class RoutingRulesResponse {
  @ApiProperty({ type: RoutingRules }) data!: RoutingRules;
}
export class RoutingRuleInput {
  @ApiProperty({ ...uuid, required: false }) id?: string;
  @ApiProperty(name) name!: string;
  @ApiProperty({ ...object, nullable: true, selfRequired: false }) condition?: Record<string, unknown> | null;
  @ApiProperty({ type: String, enum: [...routingStrategies] }) strategy!: string;
  @ApiProperty({ type: "array", items: { type: "string", format: "uuid" }, maxItems: routingLimits.members }) memberIds!: string[];
  @ApiProperty({ ...uuid, nullable: true }) teamId!: string | null;
  @ApiProperty({ ...uuid, nullable: true }) fallbackMembershipId!: string | null;
  @ApiProperty({ type: Boolean }) active!: boolean;
}
export class SaveRoutingRulesInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ ...uuid, nullable: true }) fallbackMembershipId!: string | null;
  @ApiProperty({ type: [RoutingRuleInput], maxItems: routingLimits.rules }) rules!: RoutingRuleInput[];
}
export class TestRoutingInput {
  @ApiProperty(uuid) leadId!: string;
}
export class RoutingTest {
  @ApiProperty({ type: String }) leadName!: string;
  @ApiProperty({ type: String, enum: [...routingOutcomes] }) outcome!: string;
  @ApiProperty({ ...uuid, nullable: true }) ruleId!: string | null;
  @ApiProperty({ ...uuid, nullable: true }) membershipId!: string | null;
  @ApiProperty({ type: String, nullable: true }) memberName!: string | null;
}
export class RoutingTestResponse {
  @ApiProperty({ type: RoutingTest }) data!: RoutingTest;
}
