import { Inject, Injectable } from "@nestjs/common";
import type { ActorContext } from "../tenancy/public.js";
import { Deals } from "./deals.js";

/** What Analytics may ask of Sales: read-only, always within the actor's visibility. */
@Injectable()
export class SalesQueries {
  constructor(@Inject(Deals) private readonly deals: Deals) {}

  fields(actor: ActorContext) {
    return this.deals.describeFields(actor);
  }

  query(actor: ActorContext, body: unknown) {
    return this.deals.query(actor, body);
  }

  search(actor: ActorContext, text: string, limit: number) {
    return this.deals.search(actor, text, limit);
  }
}
