import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { NotificationSubjects, Participants, type Transaction } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { summaries } from "./references.js";

/** Names contacts where another module lists what happened to them: only the contacts the reader can see now. */
@Injectable()
export class ContactSubjects implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(NotificationSubjects, {
      name: "customers.contact",
      impl: {
        type: "contact",
        describe: async (tx: Transaction, reader: ActorContext, ids: readonly string[]) =>
          [...(await summaries(tx, reader, { contactIds: [...ids] })).contacts].flatMap(([id, contact]) =>
            contact.restricted ? [] : [{ id, title: contact.name, href: `/contacts/${id}` }],
          ),
      },
    });
  }
}
