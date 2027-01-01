import type { OperatorPermission } from "@folio/contracts/operator-console";
import type { LucideIcon } from "lucide-react";
import { Activity, Blocks, Building2, Cpu, Flag, LayoutDashboard, LifeBuoy, Mail, Megaphone, Package, Plug, ReceiptText, Repeat, ScrollText, Settings, TicketPercent, UserCog, Users, Webhook } from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Without one the page is there for everyone, and shows what the role may see. */
  permission?: OperatorPermission;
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
      { href: "/overview", label: "Overview", icon: LayoutDashboard, key: "o" },
      { href: "/businesses", label: "Businesses", icon: Building2, permission: "businesses.view", key: "b" },
      { href: "/users", label: "Users", icon: Users, permission: "users.view", key: "u" },
    ],
  },
  {
    id: "monetization",
    label: "Monetization",
    items: [
      { href: "/plans", label: "Plans & Packages", icon: Package, permission: "plans.view", key: "p" },
      { href: "/subscriptions", label: "Subscriptions", icon: Repeat, permission: "subscriptions.view", key: "s" },
      { href: "/billing", label: "Billing & Transactions", icon: ReceiptText, permission: "billing.view" },
      { href: "/coupons", label: "Coupons & Discounts", icon: TicketPercent, permission: "coupons.view" },
    ],
  },
  {
    id: "product",
    label: "Product",
    items: [
      { href: "/modules", label: "Modules & Features", icon: Blocks, permission: "features.view", key: "m" },
      { href: "/flags", label: "Feature Flags", icon: Flag, permission: "features.view", key: "f" },
      { href: "/providers", label: "Integration Providers", icon: Plug, permission: "integrations.view", key: "i" },
      { href: "/emails", label: "System Email Templates", icon: Mail, permission: "content.view", key: "e" },
      { href: "/announcements", label: "Announcements", icon: Megaphone, permission: "content.view" },
    ],
  },
  {
    id: "operations",
    label: "Operations",
    items: [
      { href: "/support", label: "Customer Support", icon: LifeBuoy, permission: "support.view" },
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
      { href: "/settings", label: "Platform Settings", icon: Settings, permission: "settings.view" },
    ],
  },
];

export const allowedNavigation = (can: (permission: OperatorPermission) => boolean): NavGroup[] =>
  navigation.map((group) => ({ ...group, items: group.items.filter(({ permission }) => !permission || can(permission)) })).filter((group) => group.items.length > 0);

/** Where everyone starts. */
export const home = "/overview";
