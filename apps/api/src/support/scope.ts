import { tickets } from "@folio/database/schema/support";
import { eq, inArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { visibleCustomerIds } from "../customers/public.js";
import type { Transaction } from "../platform/public.js";
import { isAdministrator, teamsOf, type ActorContext } from "../tenancy/public.js";

/** What the ticket scope asks about a member. */
export interface TicketReader {
  administrator: boolean;
  membershipId: string;
  teamIds: readonly string[];
  /** The contacts the member can see, as a subquery. */
  contactIds: SQLWrapper;
}

/** BR-SUP-005 as a condition on `tickets`: every ticket for an administrator, else assigned to them, of their team, or about a contact they see. */
export function visibleTo(reader: TicketReader): SQL {
  if (reader.administrator) return sql`true`;
  return or(
    eq(tickets.assigneeMembershipId, reader.membershipId),
    reader.teamIds.length ? inArray(tickets.teamId, [...reader.teamIds]) : undefined,
    inArray(tickets.requesterContactId, reader.contactIds),
  ) as SQL;
}

/**
 * The one ticket scope (BR-SUP-005), ANDed into every query of a member in the same unit of work: lists, counts, reads
 * and changes. The caller adds the workspace and has checked the permission.
 */
export async function ticketScope(tx: Transaction, actor: ActorContext): Promise<SQL> {
  return visibleTo({
    administrator: isAdministrator(actor),
    membershipId: actor.membershipId,
    teamIds: (await teamsOf(tx, actor)).map((team) => team.id),
    contactIds: (await visibleCustomerIds(tx, actor)).contactIds,
  });
}
