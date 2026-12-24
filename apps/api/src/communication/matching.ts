import { findActiveContactIdsByEmail, summaries as customerSummaries } from "../customers/public.js";
import { findActiveLeadIdsByEmail, summaries as leadSummaries } from "../leads/public.js";
import type { Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";

/** Addresses one contact or lead lookup takes. */
const LOOKUP = 500;

/** A contact or lead whose email address is one of those asked for. */
export type MatchedPerson = { recordType: "CONTACT" | "LEAD"; id: string };

/** Active contacts and leads with one of these addresses, whoever may see them: for a shared mailbox (BR-COM-003). */
export async function peopleByAddress(tx: Transaction, workspaceId: string, addresses: readonly string[]): Promise<MatchedPerson[]> {
  const contacts = new Set<string>();
  const leads = new Set<string>();
  // A sender and 500 recipients pass what one lookup takes.
  for (let start = 0; start < addresses.length; start += LOOKUP) {
    const batch = addresses.slice(start, start + LOOKUP);
    for (const row of await findActiveContactIdsByEmail(tx, workspaceId, batch)) contacts.add(row.id);
    for (const row of await findActiveLeadIdsByEmail(tx, workspaceId, batch)) leads.add(row.id);
  }
  return [...[...contacts].map((id) => ({ recordType: "CONTACT" as const, id })), ...[...leads].map((id) => ({ recordType: "LEAD" as const, id }))];
}

/**
 * The same, but only those the member can see, with their names. A personal mailbox matches only these: a record its
 * owner cannot see neither makes their mail kept nor opens it to the record's readers (BR-COM-003).
 */
export async function peopleSeenBy(tx: Transaction, actor: ActorContext, addresses: readonly string[]): Promise<Array<MatchedPerson & { name: string }>> {
  const found = await peopleByAddress(tx, actor.workspaceId, addresses);
  const idsOf = (type: MatchedPerson["recordType"]) => found.flatMap((person) => (person.recordType === type ? [person.id] : []));
  const [contactIds, leadIds] = [idsOf("CONTACT"), idsOf("LEAD")];
  const contacts = contactIds.length ? (await customerSummaries(tx, actor, { contactIds })).contacts : undefined;
  const leads = leadIds.length ? await leadSummaries(tx, actor, leadIds) : undefined;
  return found.flatMap((person) => {
    const summary = (person.recordType === "CONTACT" ? contacts : leads)?.get(person.id);
    return summary && !summary.restricted ? [{ ...person, name: summary.name }] : [];
  });
}

/** The column of `conversation_links` that names the person. */
export const linkTo = (person: MatchedPerson) => (person.recordType === "CONTACT" ? { contactId: person.id } : { leadId: person.id });
