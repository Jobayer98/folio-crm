import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { quotes } from "@folio/database/schema/sales-operations";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/** The quotes for a merged contact move to the survivor, sent ones too: their lines, total and dates stay as sent. */
@Injectable()
export class SalesOperationsMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const impl = columnMerge({
      name: "sales-operations.quotes",
      entity: "CONTACT",
      records: "QUOTES",
      table: quotes,
      id: quotes.id,
      workspaceId: quotes.workspaceId,
      column: quotes.contactId,
      version: quotes.rowVersion,
      updatedAt: quotes.updatedAt,
    });
    this.participants.register(MergeParticipants, { name: impl.name, impl });
  }
}
