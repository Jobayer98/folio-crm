import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ExportParticipants, Participants } from "../platform/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";

/** Registers companies and contacts as exportable lists (Data transfer §H), read through the owner's own list query. */
@Injectable()
export class CustomerExport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Companies) private readonly companies: Companies,
    @Inject(Contacts) private readonly contacts: Contacts,
  ) {}

  onModuleInit() {
    this.participants.register(ExportParticipants, {
      name: "customers.companies",
      impl: {
        entity: "COMPANY",
        fields: (actor) => this.companies.describeFields(actor),
        page: (actor, body, keys, cursor) => this.companies.exportPage(actor, body, keys, cursor),
      },
    });
    this.participants.register(ExportParticipants, {
      name: "customers.contacts",
      impl: {
        entity: "CONTACT",
        fields: (actor) => this.contacts.describeFields(actor),
        page: (actor, body, keys, cursor) => this.contacts.exportPage(actor, body, keys, cursor),
      },
    });
  }
}
