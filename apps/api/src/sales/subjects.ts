import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { summaries } from "./references.js";

/** Names deals in notifications (BR-NTF-003): only the deals the reader can see now. */
@Injectable()
export class DealSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "sales.deal",
      impl: {
        type: "deal",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) =>
          [...(await summaries(tx, reader, ids)).values()].flatMap((deal) => (deal.restricted ? [] : [{ id: deal.id, title: deal.title, href: `/deals/${deal.id}` }])),
      },
    });
  }
}
