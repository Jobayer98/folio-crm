import { Inject, Injectable } from "@nestjs/common";
import { describeFields } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { Deals } from "./deals.js";
import { dealFields } from "./fields.js";

/** What Analytics may ask of Sales: read-only, always within the actor's visibility. */
@Injectable()
export class SalesQueries {
  readonly fields = describeFields(dealFields);

  constructor(@Inject(Deals) private readonly deals: Deals) {}

  query(actor: ActorContext, body: unknown) {
    return this.deals.query(actor, body);
  }

  search(actor: ActorContext, text: string, limit: number) {
    return this.deals.search(actor, text, limit);
  }
}
