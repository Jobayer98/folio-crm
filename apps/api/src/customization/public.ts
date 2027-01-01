// Customization's public interface. Records' owners validate pick-list values and custom values here; contexts that
// use an option as a default register a counter so it cannot be archived from under them (BR-CFG-002).
export { OptionDefaultReferences, assertOption, ensureOption, isActiveOption, type OptionDefaultReference } from "./option-sets.js";
export { customFieldSet, readCustomValues, writeCustomValues, type CustomFieldSet } from "./custom-values.js";
export { customDescriptors, formCustomFields, importableCustomFields, pickListChoices, type FormCustomField } from "./descriptors.js";
export { importTextReader, type ImportTextReader } from "./import-text.js";
export { TagUsages, assertTags, tagDescriptor, type TagUsage } from "./tags.js";
export { SavedViews, ViewEntities, withView, type ViewEntity } from "./views.js";
export { AppliedView, customFieldsView, customFieldsWrite, tagIdsView, tagIdsWrite } from "./types.js";
export { CustomizationModule } from "./module.js";
