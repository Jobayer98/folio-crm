import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { OptionSetsController } from "./controller.js";
import { CustomizationErasure } from "./erasure.js";
import { OptionSets } from "./option-sets.js";

/** Customization: the workspace's pick lists, and with later chores its fields, tags and saved views. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [OptionSetsController],
  providers: [OptionSets, CustomizationErasure],
  exports: [OptionSets],
})
export class CustomizationModule {}
