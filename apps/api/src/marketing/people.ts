import { type FilterGroup, leavesOf } from "@folio/contracts/analytics";
import type { SegmentEntity } from "@folio/contracts/marketing";
import { contactConditionTarget, summaries } from "../customers/public.js";
import { leadConditionTarget } from "../leads/public.js";
import { ConditionInvalid, checkCondition, type ConditionTarget, type QueryField, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";

const targets: Record<SegmentEntity, (tx: Transaction, actor: ActorContext) => Promise<ConditionTarget>> = {
  CONTACT: contactConditionTarget,
  LEAD: leadConditionTarget,
};

/** A stored condition against today's fields: the condition, or why it no longer works. */
export type Checked = { filter: FilterGroup } | { problem: string };

export function checkStored(fields: readonly QueryField[], filter: unknown): Checked {
  try {
    return { filter: checkCondition(fields, filter) };
  } catch (error) {
    if (error instanceof ConditionInvalid) return { problem: error.message };
    throw error;
  }
}

/** The companies that conditions name, in any field that points to one. */
export function companiesIn(fields: readonly QueryField[], filters: readonly FilterGroup[]): string[] {
  const keys = new Set(fields.filter((field) => field.reference === "company").map((field) => field.key));
  const named = filters.flatMap(leavesOf).flatMap((leaf) => (keys.has(leaf.field) && typeof leaf.value !== "boolean" ? leaf.value : []));
  return [...new Set(named)];
}

/** The people of one kind that the actor can see: active ones, by the owner's own rules. */
export const peopleOf = (tx: Transaction, actor: ActorContext, entity: SegmentEntity) => targets[entity](tx, actor);

/** As the contact list does it: a company the actor cannot see matches nobody, whatever a condition says. */
export async function withVisible(tx: Transaction, actor: ActorContext, target: ConditionTarget, filters: readonly FilterGroup[]): Promise<ConditionTarget> {
  const companyIds = companiesIn(target.fields, filters);
  if (companyIds.length === 0) return target;
  const { companies } = await summaries(tx, actor, { companyIds });
  const seen = new Set([...companies.values()].flatMap((company) => (company.restricted ? [] : [company.id])));
  const keys = target.fields.filter((field) => field.reference === "company").map((field) => field.key);
  return { ...target, visible: Object.fromEntries(keys.map((key) => [key, seen])) };
}
