import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { LeadsController } from "./controller.js";
import { Leads } from "./leads.js";

/** Leads (MOD-LEA): capture, assignment, status changes, archive (M04-C03); conversion arrives in M05-C03. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [LeadsController],
  providers: [Leads],
})
export class LeadsModule {}
