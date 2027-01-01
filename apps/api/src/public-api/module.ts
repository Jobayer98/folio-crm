import { Module } from "@nestjs/common";
import { CalendarModule } from "../calendar/module.js";
import { CustomersModule } from "../customers/module.js";
import { IntegrationsModule } from "../integrations/module.js";
import { LeadsModule } from "../leads/module.js";
import { SalesModule } from "../sales/module.js";
import { SupportModule } from "../support/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { PublicCompaniesController, PublicContactsController, PublicLeadsController } from "./controller.js";
import { KeyCommands } from "./commands.js";
import { RecordWebhooks } from "./webhooks.js";

/** The versioned public API for the workspace's own systems, by API key, and the same records in outbound webhooks. */
@Module({
  imports: [IntegrationsModule, LeadsModule, CustomersModule, SalesModule, SupportModule, CalendarModule, TenancyModule],
  controllers: [PublicLeadsController, PublicContactsController, PublicCompaniesController],
  providers: [KeyCommands, RecordWebhooks],
})
export class PublicApiModule {}
