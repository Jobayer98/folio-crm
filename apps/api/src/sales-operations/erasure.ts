import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { products } from "@folio/database/schema/sales-operations";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

/** A workspace's erasure removes its product catalog. */
@Injectable()
export class SalesOperationsErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "sales-operations.workspace";
    this.participants.register(ErasurePurgers, {
      name,
      impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [products], workspaceId, limit) },
    });
  }
}
