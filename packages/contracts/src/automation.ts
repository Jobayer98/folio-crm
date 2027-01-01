import { z } from "zod";
import { FilterProblem, checkFilter, type FieldDescriptor, type FilterGroup } from "./analytics.js";
import { leadStatuses } from "./leads.js";

// Browser-safe rules of an automation rule (BR-AUT-001 to BR-AUT-005): the closed catalogue of triggers and actions,
// and the checks the API runs on every save. The web app builds its form from the same catalogue.

export const automationLimits = {
  rules: 200,
  nameLength: 80,
  steps: 10,
  conditionBytes: 16_384,
  stepsBytes: 32_768,
  people: 20,
  valueLength: 5_000,
} as const;

export const ruleEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL"] as const;
export type RuleEntity = (typeof ruleEntities)[number];
export const automationRuleStatuses = ["DRAFT", "ACTIVE", "PAUSED", "DISABLED"] as const;
export type AutomationRuleStatus = (typeof automationRuleStatuses)[number];
export const automationPauseReasons = ["MEMBER", "CONDITION_INVALID", "AUTHOR_INACTIVE", "RATE_EXCEEDED"] as const;
export const automationRunStatuses = ["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "SKIPPED", "SKIPPED_INVALID", "REFUSED"] as const;
export type AutomationRunStatus = (typeof automationRunStatuses)[number];
export const dryRunOutcomes = ["WOULD_DO", "NO_CHANGE", "WOULD_FAIL", "NOT_REACHED"] as const;
export type DryRunOutcome = (typeof dryRunOutcomes)[number];

/** What a parameter holds, which decides both its check and its control in the form. */
export type ParameterType =
  | "text"
  | "integer"
  | "choice"
  /** The ID of a pipeline, stage, inbox, capture source, tag or member, as `reference` says. */
  | "reference"
  /** A member, or `ROUTING` for whoever the workspace's lead routing rules choose. */
  | "newOwner"
  /** One person: the record's owner, the rule's author, or a named member. */
  | "person"
  /** The record's owner, the rule's author, or up to 20 named members. */
  | "people"
  /** A field of the record a rule may set: `custom.<key>` or `lifecycleStage`. */
  | "field"
  /** The value for that field; null clears it. */
  | "value"
  /** A time of day in the workspace's time zone, `HH:MM`. */
  | "time"
  /** A day the record has: `expectedCloseDate`, `custom.<key>` of a date field, or `taskDue`, the day an open task on it is due. */
  | "dateField";
export type ParameterReference = "pipeline" | "stage" | "inbox" | "captureSource" | "tag" | "member";

export interface RuleParameter {
  key: string;
  label: string;
  type: ParameterType;
  required: boolean;
  reference?: ParameterReference;
  options?: ReadonlyArray<{ value: string; label: string }>;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  /** Text that keeps its line breaks. */
  multiline?: boolean;
  /** Text that may contain merge fields. */
  mergeFields?: boolean;
}

export interface TriggerSpec {
  kind: string;
  label: string;
  /** The records the rule works on; with several, the `record` parameter says which. */
  entities: readonly RuleEntity[];
  parameters: readonly RuleParameter[];
}
export interface ActionSpec {
  kind: string;
  label: string;
  entities: readonly RuleEntity[];
  parameters: readonly RuleParameter[];
}

export const entityLabels: Record<RuleEntity, string> = { LEAD: "Lead", CONTACT: "Contact", COMPANY: "Company", DEAL: "Deal" };
const statusLabels: Record<(typeof leadStatuses)[number], string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  CONVERTED: "Converted",
  DISQUALIFIED: "Disqualified",
};
// A conversion is a trigger of its own and never a status change.
const statusOptions = leadStatuses.filter((status) => status !== "CONVERTED").map((value) => ({ value, label: statusLabels[value] }));
const recordParameter = (entities: readonly RuleEntity[]): RuleParameter => ({
  key: "record",
  label: "Record",
  type: "choice",
  required: true,
  options: entities.map((value) => ({ value, label: entityLabels[value] })),
});
/** An owner chosen by the lead routing rules when the step runs. */
export const BY_ROUTING = "ROUTING";
const optional = (key: string, label: string, reference: ParameterReference): RuleParameter => ({ key, label, type: "reference", reference, required: false });
const stages = [optional("pipelineId", "Pipeline", "pipeline"), optional("fromStageId", "From stage", "stage"), optional("toStageId", "To stage", "stage")];

const timeOfDay: RuleParameter = { key: "time", label: "Time", type: "time", required: true };

/** What a rule may start on (BR-AUT-002, BR-AUT-003). Nothing outside this list can start one. */
export const ruleTriggers = [
  { kind: "lead.created", label: "A lead is created", entities: ["LEAD"], parameters: [] },
  { kind: "lead.captured", label: "A lead arrives from a capture source or form", entities: ["LEAD"], parameters: [optional("sourceId", "Capture source", "captureSource")] },
  { kind: "lead.assigned", label: "A lead gets an owner", entities: ["LEAD"], parameters: [] },
  {
    kind: "lead.status-changed",
    label: "A lead's status changes",
    entities: ["LEAD"],
    parameters: [
      { key: "from", label: "From", type: "choice", required: false, options: statusOptions },
      { key: "to", label: "To", type: "choice", required: false, options: statusOptions },
    ],
  },
  { kind: "lead.converted", label: "A lead is converted", entities: ["LEAD"], parameters: [] },
  { kind: "contact.created", label: "A contact is created", entities: ["CONTACT"], parameters: [] },
  { kind: "company.created", label: "A company is created", entities: ["COMPANY"], parameters: [] },
  { kind: "deal.created", label: "A deal is created", entities: ["DEAL"], parameters: [] },
  { kind: "deal.assigned", label: "A deal gets an owner", entities: ["DEAL"], parameters: [] },
  { kind: "deal.stage-changed", label: "A deal moves to another stage", entities: ["DEAL"], parameters: stages },
  { kind: "deal.won", label: "A deal is won", entities: ["DEAL"], parameters: [] },
  { kind: "deal.lost", label: "A deal is lost", entities: ["DEAL"], parameters: [] },
  { kind: "task.completed", label: "A task on a record is completed", entities: ruleEntities, parameters: [recordParameter(ruleEntities)] },
  {
    kind: "conversation.message-received",
    label: "An email arrives from a lead or contact",
    entities: ["LEAD", "CONTACT"],
    parameters: [recordParameter(["LEAD", "CONTACT"]), optional("inboxId", "Inbox", "inbox")],
  },
  { kind: "meeting.booked", label: "A meeting is booked", entities: ["LEAD", "CONTACT"], parameters: [recordParameter(["LEAD", "CONTACT"])] },
  { kind: "daily", label: "Every day at a time", entities: ruleEntities, parameters: [recordParameter(ruleEntities), timeOfDay] },
  {
    kind: "relative-date",
    label: "Days before or after a date",
    entities: ["LEAD", "CONTACT", "DEAL"],
    parameters: [
      recordParameter(["LEAD", "CONTACT", "DEAL"]),
      { key: "field", label: "Date", type: "dateField", required: true },
      { key: "days", label: "Days", type: "integer", required: true, minimum: 0, maximum: 365 },
      { key: "when", label: "Before or after", type: "choice", required: true, options: [{ value: "BEFORE", label: "Before" }, { value: "AFTER", label: "After" }] },
      timeOfDay,
    ],
  },
] as const satisfies readonly TriggerSpec[];
export type TriggerKind = (typeof ruleTriggers)[number]["kind"];
/** The triggers that look for their records every day (BR-AUT-003); all others wait for an event. */
export const scheduleKinds = ["daily", "relative-date"] as const satisfies readonly TriggerKind[];
export type ScheduleKind = (typeof scheduleKinds)[number];
export type EventTriggerKind = Exclude<TriggerKind, ScheduleKind>;
export type ScheduleTrigger = { time: string } & (
  | { kind: "daily"; record: RuleEntity }
  | { kind: "relative-date"; record: "LEAD" | "CONTACT" | "DEAL"; field: string; days: number; when: "BEFORE" | "AFTER" }
);
/** The trigger as a schedule, or null when it waits for an event. */
export const scheduleOf = (trigger: Record<string, unknown> & { kind: string }): ScheduleTrigger | null =>
  scheduleKinds.some((kind) => kind === trigger.kind) ? (trigger as unknown as ScheduleTrigger) : null;

export const taskPriorityOptions = [
  { value: "LOW", label: "Low" },
  { value: "NORMAL", label: "Normal" },
  { value: "HIGH", label: "High" },
] as const;
const tag: RuleParameter = { key: "tagId", label: "Tag", type: "reference", reference: "tag", required: true };

/** What a rule may do (BR-AUT-005, BR-AUT-009). Nothing outside this list can be done by one. */
export const ruleActions = [
  {
    kind: "create-task",
    label: "Create a task",
    entities: ruleEntities,
    parameters: [
      { key: "title", label: "Title", type: "text", required: true, maxLength: 200 },
      { key: "dueInDays", label: "Due in days", type: "integer", required: true, minimum: 0, maximum: 365 },
      { key: "assignee", label: "Assignee", type: "person", required: true },
      { key: "priority", label: "Priority", type: "choice", required: false, options: taskPriorityOptions },
    ],
  },
  {
    kind: "assign-owner",
    label: "Assign the lead",
    entities: ["LEAD"],
    parameters: [{ key: "membershipId", label: "New owner", type: "newOwner", required: true }],
  },
  { kind: "add-tag", label: "Add a tag", entities: ruleEntities, parameters: [tag] },
  { kind: "remove-tag", label: "Remove a tag", entities: ruleEntities, parameters: [tag] },
  {
    kind: "set-field",
    label: "Set a field",
    entities: ruleEntities,
    parameters: [
      { key: "field", label: "Field", type: "field", required: true },
      { key: "value", label: "Value", type: "value", required: true },
    ],
  },
  {
    kind: "add-note",
    label: "Add a note",
    entities: ruleEntities,
    parameters: [
      { key: "subject", label: "Subject", type: "text", required: true, maxLength: 200, mergeFields: true },
      { key: "text", label: "Text", type: "text", required: false, maxLength: 2_000, multiline: true, mergeFields: true },
    ],
  },
  {
    kind: "notify",
    label: "Notify someone",
    entities: ruleEntities,
    parameters: [
      { key: "recipients", label: "Who", type: "people", required: true },
      { key: "message", label: "Message", type: "text", required: true, maxLength: 200 },
    ],
  },
] as const satisfies readonly ActionSpec[];
export type ActionKind = (typeof ruleActions)[number]["kind"];

const recordPermissions = { LEAD: "leads", CONTACT: "contacts", COMPANY: "companies", DEAL: "deals" } as const satisfies Record<RuleEntity, string>;
/** The permission every rule on these records needs. */
export const readPermission = (entity: RuleEntity) => `${recordPermissions[entity]}.read` as const;
/** The permission a step needs of its rule (BR-AUT-007); notifying a colleague needs none beyond seeing the record. */
export function stepPermission(action: ActionKind, entity: RuleEntity) {
  switch (action) {
    case "create-task":
      return "tasks.create";
    case "assign-owner":
      return "leads.assign";
    case "add-note":
      return "activities.log";
    case "notify":
      return readPermission(entity);
    default:
      return `${recordPermissions[entity]}.update` as const;
  }
}

/** What a note may say about its record; anything else in double braces is refused. */
export const noteMergeFields = ["record.name", "rule.name", "date"] as const;
export type NoteMergeField = (typeof noteMergeFields)[number];
const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

export type Person = { type: "owner" } | { type: "author" } | { type: "member"; membershipId: string };
export type People = { type: "owner" } | { type: "author" } | { type: "members"; members: string[] };
export type FieldValue = string | number | boolean | string[] | null;
export type RuleTrigger = { kind: TriggerKind } & Record<string, unknown>;
export type RuleStep =
  | { action: "create-task"; title: string; dueInDays: number; assignee: Person; priority?: "LOW" | "NORMAL" | "HIGH" }
  /** A member's ID, or `BY_ROUTING`. */
  | { action: "assign-owner"; membershipId: string }
  | { action: "add-tag" | "remove-tag"; tagId: string }
  | { action: "set-field"; field: string; value: FieldValue }
  | { action: "add-note"; subject: string; text?: string }
  | { action: "notify"; recipients: People; message: string };

export interface RuleContent {
  trigger: RuleTrigger;
  condition: FilterGroup | null;
  steps: RuleStep[];
}
export type Problems = Record<string, string>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

function text(value: unknown, parameter: RuleParameter): { value: string } | { problem: string } {
  const max = parameter.maxLength ?? 200;
  const problem = { problem: `Enter 1 to ${max} characters.` };
  if (typeof value !== "string") return problem;
  const trimmed = value.replace(/\r\n?/g, "\n").trim();
  const plain = parameter.multiline ? trimmed.replace(/[\n\t]/g, " ") : trimmed;
  const length = Array.from(trimmed).length;
  if (length < 1 || length > max || /[\p{Cc}\p{Cs}]/u.test(plain)) return problem;
  if (parameter.mergeFields) {
    for (const [, name] of trimmed.matchAll(FIELD)) {
      if (!noteMergeFields.some((known) => known === name)) return { problem: `{{${name}}} is not a field a note can use.` };
    }
  }
  return { value: trimmed };
}

function person(value: unknown, many: boolean): { value: Person | People } | { problem: string } {
  const problem = { problem: many ? "Choose who to notify." : "Choose who gets it." };
  if (!isObject(value)) return problem;
  const keys = Object.keys(value).length;
  if ((value.type === "owner" || value.type === "author") && keys === 1) return { value: { type: value.type } };
  if (!many && value.type === "member" && keys === 2 && isId(value.membershipId)) return { value: { type: "member", membershipId: value.membershipId.toLowerCase() } };
  if (many && value.type === "members" && keys === 2 && Array.isArray(value.members) && value.members.every(isId)) {
    const members = [...new Set(value.members.map((id: string) => id.toLowerCase()))];
    if (members.length < 1 || members.length > automationLimits.people) return { problem: `Choose 1 to ${automationLimits.people} members.` };
    return { value: { type: "members", members } };
  }
  return problem;
}

function fieldValue(value: unknown): { value: FieldValue } | { problem: string } {
  const problem = { problem: "Enter a value for this field." };
  if (value === null || typeof value === "boolean") return { value };
  if (typeof value === "number") return Number.isFinite(value) ? { value } : problem;
  if (typeof value === "string") return value.length <= automationLimits.valueLength ? { value } : problem;
  if (Array.isArray(value) && value.length <= 100 && value.every((one) => typeof one === "string" && one.length <= 100)) return { value: value as string[] };
  return problem;
}

function checkParameter(parameter: RuleParameter, value: unknown): { value: unknown } | { problem: string } {
  switch (parameter.type) {
    case "text":
      return text(value, parameter);
    case "integer": {
      const { minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = parameter;
      return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum ? { value } : { problem: `Enter a whole number from ${minimum} to ${maximum}.` };
    }
    case "choice":
      return parameter.options?.some((option) => option.value === value) ? { value } : { problem: "Choose one from the list." };
    case "reference":
      return isId(value) ? { value: value.toLowerCase() } : { problem: "Choose one from the list." };
    case "newOwner":
      return value === BY_ROUTING || isId(value) ? { value: value === BY_ROUTING ? value : value.toLowerCase() } : { problem: "Choose one from the list." };
    case "person":
      return person(value, false);
    case "people":
      return person(value, true);
    case "field":
      return typeof value === "string" && /^(lifecycleStage|custom\.[a-z][a-z0-9_]{0,39})$/.test(value) ? { value } : { problem: "Choose a field a rule can set." };
    case "value":
      return fieldValue(value);
    case "time":
      return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? { value } : { problem: "Enter a time, such as 09:00." };
    case "dateField":
      return typeof value === "string" && /^(expectedCloseDate|taskDue|custom\.[a-z][a-z0-9_]{0,39})$/.test(value) ? { value } : { problem: "Choose a date of the record." };
  }
}

/** Checks one trigger's or step's parameters; undefined and absent mean the same, anything unknown is refused. */
function checkParameters(raw: Record<string, unknown>, own: string, parameters: readonly RuleParameter[], at: string, problems: Problems) {
  const found: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (key !== own && !parameters.some((parameter) => parameter.key === key)) problems[`${at}.${key}`] = "This setting is not known here.";
  }
  for (const parameter of parameters) {
    const value = raw[parameter.key];
    if (value === undefined) {
      if (parameter.required) problems[`${at}.${parameter.key}`] = `${parameter.label} is required.`;
      continue;
    }
    const result = checkParameter(parameter, value);
    if ("problem" in result) problems[`${at}.${parameter.key}`] = result.problem;
    else found[parameter.key] = result.value;
  }
  return found;
}

export const triggerSpec = (kind: unknown): TriggerSpec | undefined => ruleTriggers.find((trigger) => trigger.kind === kind);
export const actionSpec = (kind: unknown): ActionSpec | undefined => ruleActions.find((action) => action.kind === kind);

/** The kind of record a checked trigger gives its rule. */
export function entityOf(trigger: RuleTrigger): RuleEntity {
  const spec = triggerSpec(trigger.kind);
  const entity = spec?.entities.length === 1 ? spec.entities[0] : ruleEntities.find((one) => one === trigger.record);
  if (!entity) throw new Error("A checked trigger names its record.");
  return entity;
}

export function checkTrigger(raw: unknown): { trigger: RuleTrigger; entity: RuleEntity } | { problems: Problems } {
  const spec = isObject(raw) ? triggerSpec(raw.kind) : undefined;
  if (!isObject(raw) || !spec) return { problems: { "trigger.kind": "Choose what starts the rule." } };
  const problems: Problems = {};
  const trigger = { kind: spec.kind as TriggerKind, ...checkParameters(raw, "kind", spec.parameters, "trigger", problems) } as RuleTrigger;
  if (Object.keys(problems).length) return { problems };
  return { trigger, entity: entityOf(trigger) };
}

export function checkSteps(raw: unknown, entity: RuleEntity): { steps: RuleStep[] } | { problems: Problems } {
  if (!Array.isArray(raw) || raw.length < 1) return { problems: { steps: "Add at least one step." } };
  if (raw.length > automationLimits.steps) return { problems: { steps: `Use at most ${automationLimits.steps} steps.` } };
  const problems: Problems = {};
  const steps = raw.map((step: unknown, index) => {
    const at = `steps[${index}]`;
    const spec = isObject(step) ? actionSpec(step.action) : undefined;
    if (!isObject(step) || !spec) {
      problems[`${at}.action`] = "Choose what the step does.";
      return undefined;
    }
    if (!spec.entities.includes(entity)) problems[`${at}.action`] = `A rule on a ${entityLabels[entity].toLowerCase()} can't do this.`;
    const found = checkParameters(step, "action", spec.parameters, at, problems);
    if (found.field === "lifecycleStage" && entity !== "CONTACT" && entity !== "COMPANY") problems[`${at}.field`] = "Only contacts and companies have a lifecycle stage.";
    return { action: spec.kind, ...found } as RuleStep;
  });
  if (Object.keys(problems).length) return { problems };
  if (bytes(steps) > automationLimits.stepsBytes) return { problems: { steps: "The steps are too long together. Shorten their texts." } };
  return { steps: steps as RuleStep[] };
}

/** Null means every record; otherwise a filter tree over the record's fields. */
export function checkRuleCondition(raw: unknown, fields: readonly FieldDescriptor[]): { condition: FilterGroup | null } | { problems: Problems } {
  if (raw === null || raw === undefined) return { condition: null };
  try {
    const condition = checkFilter(raw, fields, "condition");
    if (bytes(condition) > automationLimits.conditionBytes) return { problems: { condition: "The condition is too long. Use fewer values." } };
    return { condition };
  } catch (error) {
    if (error instanceof FilterProblem) return { problems: { [error.path]: error.message } };
    throw error;
  }
}

/** Fills a note's merge fields. Each text is read once, so a value that looks like a field stays as it is. */
export const fillNote = (template: string, values: Record<NoteMergeField, string>) =>
  template.replace(FIELD, (whole, name: string) => {
    const field = noteMergeFields.find((known) => known === name);
    return field ? values[field].replace(/[\s\p{Cc}\p{Cs}]+/gu, " ").trim() : whole;
  });

const id = (message: string) => z.string({ error: message }).regex(UUID, message).transform((value) => value.toLowerCase());
const recordVersion = z.number({ error: "Reload the page and try again." }).int().min(1).max(2_147_483_647);
const name = z
  .string({ error: "Give the rule a name." })
  .trim()
  .refine((value) => Array.from(value).length >= 1 && Array.from(value).length <= automationLimits.nameLength && !/[\p{Cc}\p{Cs}]/u.test(value), `Enter 1 to ${automationLimits.nameLength} characters.`);
const content = {
  trigger: z.unknown(),
  condition: z.unknown(),
  steps: z.unknown(),
  /** The permissions the rule acts with (BR-AUT-007). */
  ceiling: z.array(z.string().max(64), { error: "Choose what the rule may do." }).min(1, "Choose what the rule may do.").max(50),
};
/** `createAutomationRule`; the trigger, condition and steps are then checked against the catalogue and the record's fields. */
export const createAutomationRuleInput = z.strictObject({ name, ...content });
/** `saveAutomationRuleVersion`: a new version by the caller, who becomes the rule's author. */
export const saveAutomationRuleInput = z.strictObject({ expectedVersion: recordVersion, name: name.optional(), ...content });
/** `dryRunAutomationRule`: the rule as it is on the page, saved or not, and the record to try it on (BR-AUT-010). */
export const dryRunAutomationRuleInput = z.strictObject({ name: name.optional(), recordId: id("Choose a record."), ...content });
export const automationRuleVersionInput = z.strictObject({ expectedVersion: recordVersion });

export const listAutomationRulesQuery = z.strictObject({ status: z.enum(automationRuleStatuses, "Choose a status.").optional() });
export const listAutomationRunsQuery = z.strictObject({
  ruleId: id("Choose a rule.").optional(),
  recordId: id("Choose a record.").optional(),
  status: z.enum(automationRunStatuses, "Choose a status.").optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z.coerce.number({ error: "Use 1 to 100." }).int().min(1, "Use 1 to 100.").max(100, "Use 1 to 100.").optional(),
});
export type ListAutomationRunsQuery = z.infer<typeof listAutomationRunsQuery>;
