import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { ViewEntities } from "../customization/public.js";
import { Participants, describeFields } from "../platform/public.js";
import { companyQueryFields, contactQueryFields } from "./fields.js";

/** The fields saved views of contacts and companies are checked against: the same the list offers. */
@Injectable()
export class CustomerListViews implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ViewEntities, {
      name: "customers.contacts",
      impl: { entity: "CONTACT", fields: async (tx, workspaceId) => describeFields(await contactQueryFields(tx, workspaceId)) },
    });
    this.participants.register(ViewEntities, {
      name: "customers.companies",
      impl: { entity: "COMPANY", fields: async (tx, workspaceId) => describeFields(await companyQueryFields(tx, workspaceId)) },
    });
  }
}
