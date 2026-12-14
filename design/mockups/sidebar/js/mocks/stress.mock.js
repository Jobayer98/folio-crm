// Ninety extra destinations, to prove the sidebar stays usable at 100+ items. They are ordinary registry rows:
// no renderer, search or management code knows they exist.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  const NOUNS = ["Invoices", "Quotes", "Contracts", "Projects", "Tickets", "Assets", "Vendors", "Events", "Courses", "Properties"];
  const VIEWS = ["All records", "Mine", "Recently changed", "Waiting on the customer and overdue for review", "Archive", "Import history", "Field settings", "Automations"];

  const registry = [];
  NOUNS.forEach((noun, i) => {
    const id = `custom-${noun.toLowerCase()}`;
    const base = { groupId: "custom-objects", permissions: ["contacts.view"], permissionMode: "all", requiredModules: ["crm"], customizable: true };
    registry.push({ ...base, id, label: noun, icon: "boxes", type: "submenu", order: (i + 1) * 100, pinnable: false });
    VIEWS.forEach((view, j) => {
      registry.push({ ...base, id: `${id}-${j}`, parentId: id, label: view, type: "link", path: `/objects/${noun.toLowerCase()}/${j}`, page: "list", order: j, pinnable: true });
    });
  });

  FolioNav.stress = Object.freeze({
    groups: [{ id: "custom-objects", label: "Custom objects", order: 70, region: "scroll" }],
    registry,
  });
})(globalThis);
