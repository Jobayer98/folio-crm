import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ViewEntities } from "../customization/public.js";
import { Participants, describeFields } from "../platform/public.js";
import { dealQueryFields } from "./fields.js";

/** The fields saved views of deals are checked against: the same the list offers. */
@Injectable()
export class DealListViews implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ViewEntities, {
      name: "sales.deals",
      impl: { entity: "DEAL", fields: async (tx, workspaceId) => describeFields(await dealQueryFields(tx, workspaceId)) },
    });
  }
}
