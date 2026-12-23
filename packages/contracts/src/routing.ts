import { z } from "zod";
import { FilterProblem, checkFilter, type FieldDescriptor, type FilterGroup } from "./analytics.js";

// Browser-safe rules of lead routing (BR-AUT-012): the ordered list that decides who gets a new lead.

export const routingLimits = { rules: 50, nameLength: 80, members: 100, conditionBytes: 16_384 } as const;
export const routingStrategies = ["FIXED", "ROUND_ROBIN", "FEWEST_OPEN"] as const;
export type RoutingStrategy = (typeof routingStrategies)[number];
/** Who a tested lead would go to: someone of a rule, that rule's fallback, the workspace's fallback, or nobody. */
export const routingOutcomes = ["RULE", "RULE_FALLBACK", "WORKSPACE_FALLBACK", "NOBODY"] as const;
export type RoutingOutcome = (typeof routingOutcomes)[number];

const id = (message: string) => z.string({ error: message }).regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, message).transform((value) => value.toLowerCase());
const member = id("Choose a member.");

const rule = z
  .strictObject({
    /** An existing rule keeps its ID, and with it whose turn is next; a new one has none. */
    id: id("Reload the page and try again.").optional(),
    name: z
      .string({ error: "Give the rule a name." })
      .trim()
      .refine((value) => Array.from(value).length >= 1 && Array.from(value).length <= routingLimits.nameLength && !/[\p{Cc}\p{Cs}]/u.test(value), `Enter 1 to ${routingLimits.nameLength} characters.`),
    /** A filter tree over the lead's fields, checked on its own; null or absent means every lead. */
    condition: z.unknown(),
    strategy: z.enum(routingStrategies, "Choose how the rule picks someone."),
    memberIds: z.array(member, { error: "Choose who gets the leads." }).max(routingLimits.members, `Choose at most ${routingLimits.members} members.`),
    teamId: id("Choose a team.").nullable(),
    fallbackMembershipId: member.nullable(),
    active: z.boolean({ error: "Say whether the rule is on." }),
  })
  .superRefine((value, context) => {
    const refuse = (path: "memberIds" | "teamId", message: string) => context.addIssue({ code: "custom", path: [path], message });
    if (new Set(value.memberIds).size !== value.memberIds.length) refuse("memberIds", "Choose each member once.");
    else if (value.strategy === "FIXED" && value.teamId !== null) refuse("teamId", "A fixed owner is one member, not a team.");
    else if (value.strategy === "FIXED" && value.memberIds.length !== 1) refuse("memberIds", "Choose the one member who gets these leads.");
    else if (value.teamId !== null && value.memberIds.length > 0) refuse("teamId", "Choose members or a team, not both.");
    else if (value.teamId === null && value.memberIds.length === 0) refuse("memberIds", "Choose who gets the leads.");
  });

/** `saveRoutingRules`: the whole list in its order, and who gets a lead that no rule places (null: nobody). */
export const saveRoutingRulesInput = z.strictObject({
  expectedVersion: z.number({ error: "Reload the page and try again." }).int().min(1).max(2_147_483_647),
  fallbackMembershipId: member.nullable(),
  rules: z.array(rule, { error: "Send the list of rules." }).max(routingLimits.rules, `Use at most ${routingLimits.rules} rules.`),
});
export type SaveRoutingRulesInput = z.infer<typeof saveRoutingRulesInput>;
export type RoutingRuleInput = SaveRoutingRulesInput["rules"][number];

/** `testRouting`: a lead to try the saved rules on. */
export const testRoutingInput = z.strictObject({ leadId: id("Choose a lead.") });

/** Problems by path, such as `rules[2].memberIds`, as the API names them and the page shows them. */
export function routingProblems(error: z.ZodError): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.reduce<string>((text, part) => (typeof part === "number" ? `${text}[${part}]` : text ? `${text}.${String(part)}` : String(part)), "");
    problems[path || "body"] ??= issue.code === "unrecognized_keys" ? "Unexpected fields." : issue.message;
  }
  return problems;
}

/** The condition as it will be stored, or what is wrong with it. */
export function checkRoutingCondition(raw: unknown, fields: readonly FieldDescriptor[]): { condition: FilterGroup | null } | { problem: string } {
  if (raw === null || raw === undefined) return { condition: null };
  try {
    const condition = checkFilter(raw, fields);
    if (new TextEncoder().encode(JSON.stringify(condition)).length > routingLimits.conditionBytes) return { problem: "The condition is too long. Use fewer values." };
    return { condition };
  } catch (error) {
    if (error instanceof FilterProblem) return { problem: error.message };
    throw error;
  }
}
