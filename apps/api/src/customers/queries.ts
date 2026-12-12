import { Inject, Injectable } from "@nestjs/common";
import { describeFields } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { companyFields, contactFields } from "./fields.js";

/** What Analytics may ask of Customers: read-only, always within the actor's visibility. */
@Injectable()
export class CustomerQueries {
  readonly companyFields = describeFields(companyFields);
  readonly contactFields = describeFields(contactFields);

  constructor(
    @Inject(Companies) private readonly companies: Companies,
    @Inject(Contacts) private readonly contacts: Contacts,
  ) {}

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
