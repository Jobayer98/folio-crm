import type { OperatorPermission } from "@folio/contracts/operator-console";
import type { LucideIcon } from "lucide-react";
import { ScrollText, UserCog } from "lucide-react";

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
