import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { contacts } from "@folio/database/schema/customers";
import { Participants } from "../platform/public.js";
import { MergeParticipants, columnMerge } from "./merge-kind.js";

/** Customers' own references for a company merge (BR-CUS-024): the contacts that belong to the merged company. */
@Injectable()
export class CustomerMergeParticipants implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    const impl = columnMerge({
      name: "customers.company-contacts",
      entity: "COMPANY",
      records: "CONTACTS",
      table: contacts,
      id: contacts.id,
      workspaceId: contacts.workspaceId,
      column: contacts.companyId,
      version: contacts.version,
      updatedAt: contacts.updatedAt,
    });
    this.participants.register(MergeParticipants, { name: impl.name, impl });
  }
}
