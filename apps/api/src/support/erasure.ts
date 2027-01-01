import { businessHours, slaPolicies, ticketEvents, ticketInboxes, ticketNumberSequences, tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

/** A workspace's erasure removes its tickets with their history, their numbering and the support settings (BR-SUP-009). */
@Injectable()
export class SupportErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "support.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [ticketEvents, tickets, ticketNumberSequences, ticketInboxes, slaPolicies, businessHours], workspaceId, limit) },
    });
  }
}
