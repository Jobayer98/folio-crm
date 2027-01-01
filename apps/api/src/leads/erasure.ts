import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { leadAssignments, leads } from "@folio/database/schema/leads";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

// Scoring rules have a part of their own.
const tables = [leadAssignments, leads];

/** A workspace's erasure removes its leads: after what names them, and before the contacts, companies and deals they became. */
@Injectable()
export class LeadsErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "leads.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      after: ["acquisition.workspace", "calendar.workspace", "communication.workspace", "engagement.workspace"],
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, tables, workspaceId, limit) },
    });
  }
}
