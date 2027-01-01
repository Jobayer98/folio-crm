import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { dealContacts, dealHistory, deals, pipelineStages, pipelines } from "@folio/database/schema/sales";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

// Children first: deals name stages, and stages name pipelines.
const tables = [dealContacts, dealHistory, deals, pipelineStages, pipelines];

/** A workspace's erasure removes its deals with their history, then its pipelines. */
@Injectable()
export class SalesErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "sales.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      after: ["calendar.workspace", "engagement.workspace", "leads.workspace", "sales-operations.workspace"],
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, tables, workspaceId, limit) },
    });
  }
}
