import { Module } from "@nestjs/common";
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
import { CustomerImport } from "./import.js";
import { CustomerTagUsage } from "./tag-usage.js";

/** Customers: companies and contacts. */
@Module({
  imports: [AuthModule, CustomizationModule, TenancyModule],
  controllers: [CompaniesController, ContactsController],
  providers: [Companies, Contacts, CustomerQueries, CustomerTagUsage, CustomerListViews, CustomerImport, CustomerExport, CustomerReassign],
  exports: [CustomerQueries],
})
export class CustomersModule {}
