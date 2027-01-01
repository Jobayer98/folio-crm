import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import { can, type ActorContext } from "../tenancy/public.js";
import { ticketNumber } from "./rules.js";
import { ticketScope } from "./scope.js";

export const TICKET_SUBJECT = "ticket";

/** Names tickets in notifications: only those the reader can see now. */
@Injectable()
export class TicketSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "support.ticket",
      impl: {
        type: TICKET_SUBJECT,
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) => {
          if (ids.length === 0 || !can(reader, "tickets.read")) return [];
          const rows = await tx
            .select({ id: tickets.id, number: tickets.number, subject: tickets.subject })
            .from(tickets)
            .where(and(eq(tickets.workspaceId, reader.workspaceId), inArray(tickets.id, [...ids]), await ticketScope(tx, reader)));
          return rows.map((row) => ({ id: row.id, title: `${ticketNumber(row.number)} ${row.subject}`, href: `/tickets/${row.id}` }));
        },
      },
    });
  }
}
