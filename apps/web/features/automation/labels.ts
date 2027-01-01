import { type RuleEntity, triggerSpec } from "@folio/contracts/automation";
import type { RoutingStrategy } from "@folio/contracts/routing";
import { clock12 } from "../../components/shared/date-field";
import { recordKinds, type Rule, type Run, type RunDetail } from "./api";

type Tone = "neutral" | "outline" | "info" | "warning" | "success" | "danger";

export const ruleStatusLabel: Record<Rule["status"], { label: string; tone: Tone }> = {
  DRAFT: { label: "Draft", tone: "neutral" },
  ACTIVE: { label: "Active", tone: "success" },
  PAUSED: { label: "Paused", tone: "warning" },
  DISABLED: { label: "Disabled", tone: "neutral" },
};

/** Why a rule is paused, short enough for a list. */
export const pauseText: Record<NonNullable<Rule["pauseReason"]>, string> = {
  MEMBER: "Paused by a member",
  CONDITION_INVALID: "Its condition uses something that is gone",
  AUTHOR_INACTIVE: "Its author is no longer an Owner or Admin",
  RATE_EXCEEDED: "It ran too often in an hour",
};

export const runStatusLabel: Record<Run["status"], { label: string; tone: Tone }> = {
  QUEUED: { label: "Waiting", tone: "neutral" },
  RUNNING: { label: "Running", tone: "info" },
  SUCCEEDED: { label: "Succeeded", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
  SKIPPED: { label: "Skipped", tone: "outline" },
  SKIPPED_INVALID: { label: "Condition not usable", tone: "warning" },
  REFUSED: { label: "Not started", tone: "warning" },
};

export const stepStatusLabel: Record<RunDetail["steps"][number]["status"], string> = {
  SUCCEEDED: "Done",
  FAILED: "Failed",
  NO_CHANGE: "Nothing to change",
  NOT_RUN: "Not run",
};

const codes: Record<string, string> = {
  DEPTH_LIMIT: "Other rules started it, three in a row. Folio stops such chains.",
  COOLDOWN: "The rule had just run for this record.",
  BUDGET_EXCEEDED: "The workspace's rules ran as often as they may in an hour.",
  RATE_EXCEEDED: "The rule ran too often in an hour, so it was paused.",
  RULE_PAUSED: "The rule was paused before the run started.",
  RULE_DISABLED: "The rule was disabled.",
  AUTHOR_INACTIVE: "The rule's author is no longer an Owner or Admin.",
  NOT_PERMITTED: "The rule isn't allowed to do this. Allow it under “What this rule may do”.",
  FORBIDDEN: "The rule isn't allowed to do this for this record.",
  NO_OWNER: "The record has no owner.",
  RECORD_MISSING: "The record is archived or gone.",
  NOT_FOUND: "Something the step needs is gone.",
  VERSION_CONFLICT: "Someone kept changing the record at the same time.",
  GAVE_UP: "It failed several times for a technical reason.",
  RUN_CANCELLED: "Folio's support team cancelled this run.",
  INVALID_INPUT: "A value of the step is no longer accepted.",
};
export const codeText = (code: string) => codes[code] ?? `It was refused (${code}).`;

/** Why a run ended as it did, or null when its status says enough. */
export function runReason(run: Pick<Run, "status" | "refusalCode">): string | null {
  if (run.status === "SKIPPED") return "The record didn't meet the condition.";
  if (run.status === "SKIPPED_INVALID") return "The condition uses something that is gone, so the rule was paused.";
  return run.refusalCode ? codeText(run.refusalCode) : null;
}

/** Names what a trigger refers to by ID or key; undefined while it is not known to this reader. */
export type NameOf = (kind: "stage" | "pipeline" | "captureSource" | "inbox" | "dateField", value: string, entity: RuleEntity) => string | undefined;

/** A trigger in words, with its settings: "When a deal moves to Negotiation". */
export function triggerText(trigger: Record<string, unknown>, nameOf: NameOf): string {
  const kind = String(trigger.kind);
  const spec = triggerSpec(kind);
  const entity = (spec?.entities.length === 1 ? spec.entities[0] : (trigger.record as RuleEntity | undefined)) ?? "LEAD";
  const { noun } = recordKinds[entity];
  const named = (reference: Parameters<NameOf>[0], key: string, fallback: string) =>
    typeof trigger[key] === "string" ? (nameOf(reference, trigger[key], entity) ?? fallback) : null;
  const option = (key: string) => spec?.parameters.find((parameter) => parameter.key === key)?.options?.find((one) => one.value === trigger[key])?.label;
  const between = (from: string | null | undefined, to: string | null | undefined) => `${from ? ` from ${from}` : ""}${to ? ` to ${to}` : ""}`;
  const time = typeof trigger.time === "string" ? clock12(trigger.time) : "";
  switch (kind) {
    case "lead.captured": {
      const source = named("captureSource", "sourceId", "a chosen source");
      return source ? `When a lead arrives from ${source}` : "When a lead arrives from any capture source";
    }
    case "lead.status-changed":
      return `When a lead's status changes${between(option("from"), option("to"))}`;
    case "deal.stage-changed": {
      const [from, to, pipeline] = [named("stage", "fromStageId", "a chosen stage"), named("stage", "toStageId", "a chosen stage"), named("pipeline", "pipelineId", "a chosen pipeline")];
      return `When a deal moves${from || to ? between(from, to) : " to another stage"}${pipeline ? ` in ${pipeline}` : ""}`;
    }
    case "task.completed":
      return `When a task on a ${noun} is completed`;
    case "conversation.message-received": {
      const inbox = named("inbox", "inboxId", "a chosen inbox");
      return `When an email arrives from a ${noun}${inbox ? ` in ${inbox}` : ""}`;
    }
    case "meeting.booked":
      return `When a ${noun} books a meeting`;
    case "daily":
      return `Every day at ${time}, for each ${noun}`;
    case "relative-date": {
      const days = Number(trigger.days);
      const field = named("dateField", "field", "a date");
      const day = days === 0 ? "On the day of" : `${days} ${days === 1 ? "day" : "days"} ${trigger.when === "BEFORE" ? "before" : "after"}`;
      return `${day} ${field} of a ${noun}, at ${time}`;
    }
    default:
      return spec ? `When ${spec.label.charAt(0).toLowerCase()}${spec.label.slice(1)}` : "Unknown trigger";
  }
}

/** The dates of a record a schedule can count from, beside its custom date fields. */
export const builtInDates: Partial<Record<RuleEntity, ReadonlyArray<{ value: string; label: string }>>> = {
  LEAD: [{ value: "taskDue", label: "Due date of an open task" }],
  CONTACT: [{ value: "taskDue", label: "Due date of an open task" }],
  DEAL: [
    { value: "expectedCloseDate", label: "Expected close date" },
    { value: "taskDue", label: "Due date of an open task" },
  ],
};

export const strategyLabel: Record<RoutingStrategy, string> = { FIXED: "Always the same member", ROUND_ROBIN: "In turn", FEWEST_OPEN: "Fewest open leads" };
export const strategyHint: Record<RoutingStrategy, string> = {
  FIXED: "One member gets every lead of this rule.",
  ROUND_ROBIN: "Each new lead goes to the next one.",
  FEWEST_OPEN: "Whoever has the fewest new, contacted and qualified leads.",
};
