import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ExportParticipants, Participants } from "../platform/public.js";
import { Deals } from "./deals.js";

/** Registers deals as exportable lists (Data transfer §H), read through the owner's own list query. */
@Injectable()
export class DealExport implements OnModuleInit {
  constructor(
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Deals) private readonly deals: Deals,
  ) {}

  onModuleInit() {
    this.participants.register(ExportParticipants, {
      name: "sales.deals",
      impl: {
        entity: "DEAL",
        fields: (actor) => this.deals.describeFields(actor),
        page: (actor, body, keys, cursor) => this.deals.exportPage(actor, body, keys, cursor),
      },
    });
  }
}
