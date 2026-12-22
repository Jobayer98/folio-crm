import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/module.js";
import { TenancyModule } from "../tenancy/module.js";
import { OptionSetsController } from "./controller.js";
import { CustomFields } from "./custom-fields.js";
import { CustomizationErasure } from "./erasure.js";
import { CustomFieldsController } from "./fields-controller.js";
import { OptionSets } from "./option-sets.js";
import { Tags } from "./tags.js";
import { TagsController } from "./tags-controller.js";

/** Customization: the workspace's pick lists, custom fields and tags, and with a later chore its saved views. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [OptionSetsController, CustomFieldsController, TagsController],
  providers: [OptionSets, CustomFields, Tags, CustomizationErasure],
  exports: [OptionSets, CustomFields, Tags],
})
export class CustomizationModule {}
