import type { OperatorPermission } from "@folio/contracts/operator-console";
import type { LucideIcon } from "lucide-react";
import { Activity, Building2, Cpu, ScrollText, UserCog, Users, Webhook } from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  permission: OperatorPermission;
  /** `G` and then this letter opens the page. */
  key?: string;
}
export interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
}

/** The pages of the sidebar, the search and the shortcuts, in the sidebar's order. */
export const navigation: readonly NavGroup[] = [
  {
    id: "general",
    label: "General",
    items: [
      { href: "/businesses", label: "Businesses", icon: Building2, permission: "businesses.view", key: "b" },
      { href: "/users", label: "Users", icon: Users, permission: "users.view", key: "u" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      { href: "/health", label: "System Health", icon: Activity, permission: "operations.view" },
      { href: "/jobs", label: "Background Jobs", icon: Cpu, permission: "operations.view" },
      { href: "/webhooks", label: "Webhook Logs", icon: Webhook, permission: "operations.view" },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    items: [
      { href: "/admins", label: "Administrators & Roles", icon: UserCog, permission: "admins.view" },
      { href: "/audit", label: "Audit Logs", icon: ScrollText, permission: "audit.view" },
    ],
  },
];

export const allowedNavigation = (can: (permission: OperatorPermission) => boolean): NavGroup[] =>
  navigation.map((group) => ({ ...group, items: group.items.filter((item) => can(item.permission)) })).filter((group) => group.items.length > 0);

/** Where an operator starts: the first page their role opens, or their own account. */
export const homeOf = (can: (permission: OperatorPermission) => boolean) => allowedNavigation(can)[0]?.items[0]?.href ?? "/account";
