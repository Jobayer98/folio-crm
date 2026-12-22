import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ViewEntities } from "../customization/public.js";
import { Participants, describeFields } from "../platform/public.js";
import { leadQueryFields } from "./fields.js";

/** The fields saved views of leads are checked against: the same the list offers. */
@Injectable()
export class LeadListViews implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ViewEntities, {
      name: "leads.leads",
      impl: { entity: "LEAD", fields: async (tx, workspaceId) => describeFields(await leadQueryFields(tx, workspaceId)) },
    });
  }
}
