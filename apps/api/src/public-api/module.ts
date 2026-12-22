import { Module } from "@nestjs/common";
import { CustomersModule } from "../customers/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PublicCompaniesController, PublicContactsController, PublicLeadsController } from "./controller.js";
import { KeyCommands } from "./commands.js";

/** The versioned public API: leads, contacts and companies for the workspace's own systems, by API key. */
@Module({
  imports: [IntegrationsModule, LeadsModule, CustomersModule, TenancyModule],
  controllers: [PublicLeadsController, PublicContactsController, PublicCompaniesController],
  providers: [KeyCommands],
})
export class PublicApiModule {}
