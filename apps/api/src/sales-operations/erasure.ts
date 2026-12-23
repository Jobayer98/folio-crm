import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { products, quoteLines, quoteNumberSequences, quoteShareLinks, quotes, salesTargets } from "@folio/database/schema/sales-operations";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

/** A workspace's erasure removes its quotes with their links, their numbering, its product catalog and its targets. */
@Injectable()
export class SalesOperationsErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "sales-operations.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [quoteShareLinks, quoteLines, quotes, quoteNumberSequences, products, salesTargets], workspaceId, limit) },
    });
  }
}
