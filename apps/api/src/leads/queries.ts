import { Inject, Injectable } from "@nestjs/common";
import { describeFields } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { leadFields } from "./fields.js";
import { Leads } from "./leads.js";

/** What Analytics may ask of Leads: read-only, always within the actor's visibility. */
@Injectable()
export class LeadQueries {
  readonly fields = describeFields(leadFields);

  constructor(@Inject(Leads) private readonly leads: Leads) {}

  query(actor: ActorContext, body: unknown) {
    return this.leads.query(actor, body);
  }

  search(actor: ActorContext, text: string, limit: number) {
    return this.leads.search(actor, text, limit);
  }
}
