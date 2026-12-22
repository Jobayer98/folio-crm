import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ExportParticipants, Participants } from "../platform/public.js";
import { Leads } from "./leads.js";

/** Registers leads as exportable lists (Data transfer §H), read through the owner's own list query. */
@Injectable()
export class LeadExport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Leads) private readonly leads: Leads,
  ) {}

  onModuleInit() {
    this.participants.register(ExportParticipants, {
      name: "leads.leads",
      impl: {
        entity: "LEAD",
        fields: (actor) => this.leads.describeFields(actor),
        page: (actor, body, keys, cursor) => this.leads.exportPage(actor, body, keys, cursor),
      },
    });
  }
}
