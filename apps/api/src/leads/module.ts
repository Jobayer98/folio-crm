import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { LeadsController } from "./controller.js";
import { Leads } from "./leads.js";
import { LeadQueries } from "./queries.js";

/** Leads: capture, assignment, status changes, archive and conversion. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [LeadsController],
  providers: [Leads, LeadQueries],
  exports: [LeadQueries],
})
export class LeadsModule {}
