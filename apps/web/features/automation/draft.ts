import {
  actionSpec,
  automationLimits,
  checkSteps,
  checkTrigger,
  readPermission,
  ruleEntities,
  stepPermission,
  triggerSpec,
  type ActionKind,
  type RuleEntity,
  type RuleParameter,
} from "@folio/contracts/automation";
import type { FilterGroup } from "../analytics/public";
import type { Rule, RuleBody } from "./api";

/** What a control holds: text, a flag, or several choices. An empty text or list means "not set". */
export type Value = string | boolean | string[];
export type Values = Record<string, Value>;
export interface DraftStep {
  /** For React and the controls' IDs; never sent. */
  id: string;
  action: ActionKind;
  values: Values;
}
export interface RuleDraft {
  name: string;
  /** Empty until the author chose what starts the rule. */
  kind: string;
  trigger: Values;
  condition: FilterGroup | null;
  steps: DraftStep[];
  ceiling: string[];
}
/** Messages by the path the server uses, such as `trigger.time` or `steps[0].title`. */
export type Errors = Record<string, string>;

let last = 0;
export const newStepId = () => `s${++last}`;
export const emptyRule = (): RuleDraft => ({ name: "", kind: "", trigger: {}, condition: null, steps: [], ceiling: [] });

/** Where a control keeps the second half of a parameter that has two: the chosen members, or "empty the field". */
export const membersKey = (key: string) => `${key}:members`;
export const clearKey = (key: string) => `${key}:clear`;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function opened(parameters: readonly RuleParameter[], stored: Record<string, unknown>): Values {
  const values: Values = {};
  for (const { key, type } of parameters) {
    const value = stored[key];
    if (value === undefined) continue;
    if (type === "person" && isObject(value)) values[key] = value.type === "member" ? String(value.membershipId) : String(value.type);
    else if (type === "people" && isObject(value)) {
      values[key] = String(value.type);
      if (Array.isArray(value.members)) values[membersKey(key)] = value.members.map(String);
    } else if (type === "value" && value === null) values[clearKey(key)] = true;
    else values[key] = typeof value === "boolean" ? value : Array.isArray(value) ? value.map(String) : String(value);
  }
  return values;
}

function closed(parameters: readonly RuleParameter[], values: Values): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const { key, type } of parameters) {
    const value = values[key];
    if (type === "value" && values[clearKey(key)] === true) body[key] = null;
    else if (value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) continue;
    else if (type === "integer") body[key] = /^\d{1,9}$/.test(String(value).trim()) ? Number(value) : value;
    else if (type === "person") body[key] = value === "owner" || value === "author" ? { type: value } : { type: "member", membershipId: value };
    else if (type === "people") body[key] = value === "members" ? { type: value, members: values[membersKey(key)] ?? [] } : { type: value };
    else body[key] = value;
  }
  return body;
}

export function draftOf(rule: Rule): RuleDraft {
  const { kind, ...trigger } = rule.trigger as Record<string, unknown> & { kind: string };
  return {
    name: rule.name,
    kind,
    trigger: opened(triggerSpec(kind)?.parameters ?? [], trigger),
    condition: rule.condition as FilterGroup | null,
    steps: rule.steps.map((step) => {
      const { action, ...values } = step as Record<string, unknown> & { action: ActionKind };
      return { id: newStepId(), action, values: opened(actionSpec(action)?.parameters ?? [], values) };
    }),
    ceiling: [...rule.ceiling],
  };
}

/** The kind of record the rule works on, or null while its trigger does not say. */
export function entityOf({ kind, trigger }: Pick<RuleDraft, "kind" | "trigger">): RuleEntity | null {
  const spec = triggerSpec(kind);
  if (!spec) return null;
  if (spec.entities.length === 1) return spec.entities[0] ?? null;
  return ruleEntities.find((entity) => entity === trigger.record) ?? null;
}

const triggerBody = (draft: RuleDraft) => ({ kind: draft.kind, ...closed(triggerSpec(draft.kind)?.parameters ?? [], draft.trigger) });
const stepBody = (step: DraftStep) => ({ action: step.action, ...closed(actionSpec(step.action)?.parameters ?? [], step.values) });

/** The rule as it is sent, or what is wrong with it, by the same checks the server makes. */
export function bodyOf(draft: RuleDraft): { body: RuleBody } | { errors: Errors } {
  const errors: Errors = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Give the rule a name.";
  else if (Array.from(name).length > automationLimits.nameLength) errors.name = `Enter 1 to ${automationLimits.nameLength} characters.`;
  const trigger = checkTrigger(triggerBody(draft));
  if ("problems" in trigger) Object.assign(errors, trigger.problems);
  const entity = entityOf(draft);
  if (draft.steps.length === 0) errors.steps = "Add at least one step.";
  else if (entity) {
    const steps = checkSteps(draft.steps.map(stepBody), entity);
    if ("problems" in steps) Object.assign(errors, steps.problems);
  }
  if (Object.keys(errors).length > 0) return { errors };
  return {
    body: {
      name,
      trigger: triggerBody(draft),
      condition: draft.condition as Record<string, unknown> | null,
      steps: draft.steps.map(stepBody),
      ceiling: draft.ceiling,
    },
  };
}

/** What is compared to tell whether something changed: everything that is sent, without the steps' own IDs. */
export const contentOf = (draft: RuleDraft) =>
  JSON.stringify([draft.name.trim(), triggerBody(draft), draft.condition, draft.steps.map(stepBody), [...draft.ceiling].sort()]);

/** What the steps need, and always seeing the records. */
export const neededBy = (steps: readonly DraftStep[], entity: RuleEntity): string[] => [
  ...new Set<string>([readPermission(entity), ...steps.map((step) => stepPermission(step.action, entity))]),
];

/**
 * The permissions after the steps changed: what a new step needs is given with it and what no step needs any more is
 * taken back, so a rule is never left with more than it uses. What the author chose for the other steps stays.
 */
export function ceilingAfter(before: Pick<RuleDraft, "ceiling" | "steps">, steps: readonly DraftStep[], entity: RuleEntity): string[] {
  const needed = neededBy(steps, entity);
  const had = neededBy(before.steps, entity);
  return needed.filter((permission) => permission === readPermission(entity) || !had.includes(permission) || before.ceiling.includes(permission));
}
