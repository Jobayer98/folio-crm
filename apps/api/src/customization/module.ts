import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { OptionSetsController } from "./controller.js";
import { CustomFields } from "./custom-fields.js";
import { CustomizationErasure } from "./erasure.js";
import { CustomFieldsController } from "./fields-controller.js";
import { OptionSets } from "./option-sets.js";

/** Customization: the workspace's pick lists and custom fields, and with later chores its tags and saved views. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [OptionSetsController, CustomFieldsController],
  providers: [OptionSets, CustomFields, CustomizationErasure],
  exports: [OptionSets, CustomFields],
})
export class CustomizationModule {}
