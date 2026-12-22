import { Inject, Injectable } from "@nestjs/common";
import type { ActorContext } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";

/** What Analytics may ask of Customers: read-only, always within the actor's visibility. */
@Injectable()
export class CustomerQueries {
  constructor(
    @Inject(Companies) private readonly companies: Companies,
    @Inject(Contacts) private readonly contacts: Contacts,
  ) {}

  companyFields(actor: ActorContext) {
    return this.companies.describeFields(actor);
  }

  contactFields(actor: ActorContext) {
    return this.contacts.describeFields(actor);
  }

  queryCompanies(actor: ActorContext, body: unknown) {
    return this.companies.query(actor, body);
  }

  queryContacts(actor: ActorContext, body: unknown) {
    return this.contacts.query(actor, body);
  }

  searchCompanies(actor: ActorContext, text: string, limit: number) {
    return this.companies.search(actor, text, limit);
  }

  searchContacts(actor: ActorContext, text: string, limit: number) {
    return this.contacts.search(actor, text, limit);
  }
}
