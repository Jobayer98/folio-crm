import type { RuleEntity } from "@folio/contracts/automation";
import { companyConditionTarget, companyFacts, contactConditionTarget, contactFacts, summaries as customerSummaries } from "../customers/public.js";
import { leadConditionTarget, leadFacts, summaries as leadSummaries } from "../leads/public.js";
import type { ConditionTarget, Transaction } from "../platform/public.js";
import { dealConditionTarget, dealFacts, summaries as dealSummaries } from "../sales/public.js";
import type { ActorContext, Caller, Permission } from "../tenancy/public.js";

/** What a step needs to know of its record as it is now. */
export interface RecordFacts {
  name: string;
  ownerMembershipId: string | null;
  tagIds: string[];
  version: number;
}

/** How a rule reaches one kind of record: always through its owner, which applies the caller's visibility. */
interface EntityAccess {
  /** The record's type as other contexts name it. */
  type: "lead" | "contact" | "company" | "deal";
  read: Permission;
  update: Permission;
  path: string;
  target(tx: Transaction, caller: Caller): Promise<ConditionTarget>;
  facts(tx: Transaction, caller: Caller, id: string): Promise<RecordFacts | null>;
  /** Names of the records the reader can see; the others are absent. */
  names(tx: Transaction, reader: ActorContext, ids: readonly string[]): Promise<Map<string, string>>;
}

type Summary = { id: string; restricted: boolean; name?: string; title?: string };
const visibleNames = (found: ReadonlyMap<string, Summary>) =>
  new Map([...found.values()].flatMap((one) => (one.restricted ? [] : [[one.id, one.name ?? one.title ?? ""] as const])));

export const entities: Record<RuleEntity, EntityAccess> = {
  LEAD: {
    type: "lead",
    read: "leads.read",
    update: "leads.update",
    path: "leads",
    target: leadConditionTarget,
    facts: leadFacts,
    names: async (tx, reader, ids) => visibleNames(await leadSummaries(tx, reader, ids)),
  },
  CONTACT: {
    type: "contact",
    read: "contacts.read",
    update: "contacts.update",
    path: "contacts",
    target: contactConditionTarget,
    facts: contactFacts,
    names: async (tx, reader, contactIds) => visibleNames((await customerSummaries(tx, reader, { contactIds })).contacts),
  },
  COMPANY: {
    type: "company",
    read: "companies.read",
    update: "companies.update",
    path: "companies",
    target: companyConditionTarget,
    facts: companyFacts,
    names: async (tx, reader, companyIds) => visibleNames((await customerSummaries(tx, reader, { companyIds })).companies),
  },
  DEAL: {
    type: "deal",
    read: "deals.read",
    update: "deals.update",
    path: "deals",
    target: dealConditionTarget,
    facts: dealFacts,
    names: async (tx, reader, ids) => visibleNames(await dealSummaries(tx, reader, ids)),
  },
};
