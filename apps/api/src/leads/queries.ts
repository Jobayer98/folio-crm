import { Inject, Injectable } from "@nestjs/common";
import type { ActorContext } from "../tenancy/public.js";
import { Leads } from "./leads.js";

/** What Analytics may ask of Leads: read-only, always within the actor's visibility. */
@Injectable()
export class LeadQueries {
  constructor(@Inject(Leads) private readonly leads: Leads) {}

  fields(actor: ActorContext) {
    return this.leads.describeFields(actor);
  }

  query(actor: ActorContext, body: unknown) {
    return this.leads.query(actor, body);
  }

  search(actor: ActorContext, text: string, limit: number) {
    return this.leads.search(actor, text, limit);
  }
}
