import { Module } from "@nestjs/common";
import { CustomersErasure } from "./erasure.js";
import { AuthModule } from "../auth/module.js";
import { CustomizationModule } from "../customization/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { Companies } from "./companies.js";
import { Contacts } from "./contacts.js";
import { CompaniesController, ContactsController } from "./controller.js";
import { CustomerQueries } from "./queries.js";
import { CustomerListViews } from "./list-views.js";
import { CustomerExport } from "./export.js";
import { CustomerReassign } from "./reassign.js";
import { CustomerShares } from "./shares.js";
import { CustomerImport } from "./import.js";
import { CustomerTagUsage } from "./tag-usage.js";
import { CompanyMergeController, ContactMergeController, MergesController } from "./merge-controller.js";
import { CustomerMergeParticipants } from "./merge-participants.js";
import { Merges } from "./merges.js";
import { ContactSubjects } from "./subjects.js";

/** Customers: companies and contacts. */
@Module({
  imports: [AuthModule, CustomizationModule, TenancyModule],
  // The merge routes come first, so `/contacts/merge` is never read as a contact ID.
  controllers: [ContactMergeController, CompanyMergeController, MergesController, CompaniesController, ContactsController],
  providers: [Companies, Contacts, CustomerQueries, CustomerTagUsage, CustomerListViews, CustomerImport, CustomerExport, CustomerReassign, CustomerShares, Merges, CustomerMergeParticipants, ContactSubjects, CustomersErasure],
  exports: [CustomerQueries, Companies, Contacts],
})
export class CustomersModule {}
