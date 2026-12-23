import type { ActivityTargetType } from "@folio/contracts/engagement";
import { assertVisible as assertCustomersVisible, companyAccess, contactAccess, summaries as customerSummaries } from "../customers/public.js";
import { assertVisible as assertLeadsVisible, leadAccess, summaries as leadSummaries } from "../leads/public.js";
import { apiError, type Transaction } from "../platform/public.js";
import { assertVisible as assertDealsVisible, dealAccess, summaries as dealSummaries } from "../sales/public.js";
import type { ActorContext, Caller } from "../tenancy/public.js";

/** The one record an activity or task is about (BR-ENG-001). */
export interface RecordTarget {
  type: ActivityTargetType;
  id: string;
}

/** The four nullable target columns of an Engagement row; the database guarantees exactly one is set. */
export interface TargetColumns {
  leadId: string | null;
  contactId: string | null;
  companyId: string | null;
  dealId: string | null;
}

/** The row's single target. */
export function targetOf(row: TargetColumns): RecordTarget {
  if (row.leadId) return { type: "lead", id: row.leadId };
  if (row.contactId) return { type: "contact", id: row.contactId };
  if (row.companyId) return { type: "company", id: row.companyId };
  if (row.dealId) return { type: "deal", id: row.dealId };
  throw new Error("Engagement row without a target.");
}

/** The target as the four columns, for an insert. */
export function targetColumns(target: RecordTarget): TargetColumns {
  return {
    leadId: target.type === "lead" ? target.id : null,
    contactId: target.type === "contact" ? target.id : null,
    companyId: target.type === "company" ? target.id : null,
    dealId: target.type === "deal" ? target.id : null,
  };
}

const key = (target: RecordTarget) => `${target.type}:${target.id}`;

/**
 * BR-ENG-011: the target must exist in the workspace and be visible to the actor under its owner's rules. Missing,
 * hidden and foreign targets are the same 404.
 */
export async function assertTargetVisible(tx: Transaction, actor: Caller, target: RecordTarget) {
  switch (target.type) {
    case "lead":
      return assertLeadsVisible(tx, actor, [target.id]);
    case "contact":
      return void (await assertCustomersVisible(tx, actor, { contactIds: [target.id] }));
    case "company":
      return void (await assertCustomersVisible(tx, actor, { companyIds: [target.id] }));
    case "deal":
      return assertDealsVisible(tx, actor, [target.id]);
  }
}

const accessOf = { lead: leadAccess, contact: contactAccess, company: companyAccess, deal: dealAccess } as const;

/**
 * BR-ENG-014: the actor may change the target record. 404 when they cannot see it, 403 when they can only read it, as
 * with a record shared for viewing.
 */
export async function assertTargetEditable(tx: Transaction, actor: ActorContext, target: RecordTarget) {
  const { editable } = await accessOf[target.type](tx, actor, target.id);
  if (!editable) throw apiError(403, "FORBIDDEN", "You can view this record but not change it.");
}

/** How a set of targets looks to one actor: each record's display name, or null when the actor cannot see it. */
export class TargetNames {
  constructor(private readonly names: ReadonlyMap<string, string | null>) {}

  /** Null for a record the actor cannot see, whether hidden, missing or never asked about. */
  nameOf(target: RecordTarget): string | null {
    return this.names.get(key(target)) ?? null;
  }

  visible(target: RecordTarget): boolean {
    return this.nameOf(target) !== null;
  }
}

/**
 * Display names of the targets the actor can see, from each owner's `summaries`, inside the caller's unit of work. One
 * query per owner and type, whatever the number of targets; records the actor cannot see get no name.
 */
export async function describeTargets(tx: Transaction, actor: ActorContext, targets: readonly RecordTarget[]): Promise<TargetNames> {
  const ids = (type: ActivityTargetType) => [...new Set(targets.filter((t) => t.type === type).map((t) => t.id))];
  const leadIds = ids("lead");
  const contactIds = ids("contact");
  const companyIds = ids("company");
  const dealIds = ids("deal");
  const names = new Map<string, string | null>();
  if (leadIds.length) {
    for (const lead of (await leadSummaries(tx, actor, leadIds)).values()) {
      names.set(key({ type: "lead", id: lead.id }), lead.restricted ? null : lead.name);
    }
  }
  if (contactIds.length || companyIds.length) {
    const found = await customerSummaries(tx, actor, { contactIds, companyIds });
    for (const contact of found.contacts.values()) names.set(key({ type: "contact", id: contact.id }), contact.restricted ? null : contact.name);
    for (const company of found.companies.values()) names.set(key({ type: "company", id: company.id }), company.restricted ? null : company.name);
  }
  if (dealIds.length) {
    for (const deal of (await dealSummaries(tx, actor, dealIds)).values()) {
      names.set(key({ type: "deal", id: deal.id }), deal.restricted ? null : deal.title);
    }
  }
  return new TargetNames(names);
}
