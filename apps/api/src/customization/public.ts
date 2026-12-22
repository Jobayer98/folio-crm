// Customization's public interface. Records' owners validate pick-list values here; contexts that use an option as a
// default register a counter so it cannot be archived from under them (BR-CFG-002).
export { OptionDefaultReferences, assertOption, isActiveOption, type OptionDefaultReference } from "./option-sets.js";
export { CustomizationModule } from "./module.js";
