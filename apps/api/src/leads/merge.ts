import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { leads } from "@folio/database/schema/leads";
import { MergeParticipants, columnMerge } from "../customers/public.js";
import { Participants } from "../platform/public.js";

/** A converted lead keeps pointing at the record it became after that record is merged (Customers BR-CUS-024). */
@Injectable()
export class LeadMerge implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const common = { records: "LEADS" as const, table: leads, id: leads.id, workspaceId: leads.workspaceId, version: leads.version, updatedAt: leads.updatedAt };
    for (const impl of [
      columnMerge({ ...common, name: "leads.converted-contacts", entity: "CONTACT", column: leads.convertedContactId }),
      columnMerge({ ...common, name: "leads.converted-companies", entity: "COMPANY", column: leads.convertedCompanyId }),
    ]) {
      this.participants.register(MergeParticipants, { name: impl.name, impl });
    }
  }
}
