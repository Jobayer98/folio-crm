import { tickets } from "@folio/database/schema/support";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/** BR-SUP-009: the tickets of a merged contact or company move to the survivor, closed ones too. */
@Injectable()
export class SupportMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const table = { records: "TICKETS", table: tickets, id: tickets.id, workspaceId: tickets.workspaceId, version: tickets.version, updatedAt: tickets.updatedAt } as const;
    for (const impl of [
      columnMerge({ ...table, name: "support.requesters", entity: "CONTACT", column: tickets.requesterContactId }),
      columnMerge({ ...table, name: "support.companies", entity: "COMPANY", column: tickets.companyId }),
    ]) {
      this.participants.register(MergeParticipants, { name: impl.name, impl });
    }
  }
}
