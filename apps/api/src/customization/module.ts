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
import { SavedViews } from "./views.js";
import { SavedViewsController } from "./views-controller.js";

/** Customization: the workspace's pick lists, custom fields, tags and saved views. */
@Module({
  imports: [AuthModule, TenancyModule],
  controllers: [OptionSetsController, CustomFieldsController, TagsController, SavedViewsController],
  providers: [OptionSets, CustomFields, Tags, SavedViews, CustomizationErasure],
  exports: [OptionSets, CustomFields, Tags, SavedViews],
})
export class CustomizationModule {}
