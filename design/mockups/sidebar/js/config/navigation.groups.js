// Navigation groups. `region` decides where a group renders: the scrolling middle or the fixed footer.
// "favorites" is not listed: it is built from each user's pins, never configured by a workspace.
(function (root) {
  "use strict";
  const FolioNav = (root.FolioNav = root.FolioNav || {});
  FolioNav.groups = Object.freeze([
    { id: "overview", label: "Overview", order: 10, region: "scroll" },
    { id: "crm", label: "CRM", order: 20, region: "scroll" },
    { id: "communication", label: "Communication", order: 30, region: "scroll" },
    { id: "marketing", label: "Marketing", order: 40, region: "scroll" },
    { id: "automation", label: "Automation", order: 50, region: "scroll" },
    { id: "analytics", label: "Analytics", order: 60, region: "scroll" },
    { id: "system", label: "System", order: 90, region: "footer" },
  ]);
})(globalThis);
