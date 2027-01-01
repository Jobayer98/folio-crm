import { segments } from "@folio/database/schema/marketing";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ErasurePurgers, Participants, deleteWorkspaceRows } from "../platform/public.js";

/** A workspace's erasure removes its segments: their names and conditions can describe its customers. */
@Injectable()
export class MarketingErasure implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const name = "marketing.workspace";
    this.participants.register(ErasurePurgers, { name, impl: { name, purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, [segments], workspaceId, limit) } });
  }
}
