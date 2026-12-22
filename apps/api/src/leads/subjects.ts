import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { summaries } from "./references.js";

/** Names leads in notifications (BR-NTF-003): only the leads the reader can see now. */
@Injectable()
export class LeadSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "leads.lead",
      impl: {
        type: "lead",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) =>
          [...(await summaries(tx, reader, ids)).values()].flatMap((lead) => (lead.restricted ? [] : [{ id: lead.id, title: lead.name, href: `/leads/${lead.id}` }])),
      },
    });
  }
}
