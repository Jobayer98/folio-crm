import type { OperatorPermission } from "@folio/contracts/operator-console";

export interface PermissionItem {
  key: OperatorPermission;
  label: string;
  /** Marked with a shield: a mistake with it reaches many people or cannot be undone. */
  sensitive?: boolean;
}

/** Every permission by area, in words. */
export const permissionAreas: ReadonlyArray<{ area: string; items: readonly PermissionItem[] }> = [
  { area: "Businesses", items: [{ key: "businesses.view", label: "View businesses" }, { key: "businesses.manage", label: "Edit businesses" }, { key: "businesses.suspend", label: "Suspend and reactivate", sensitive: true }] },
  { area: "Users", items: [{ key: "users.view", label: "View user directory" }, { key: "users.manage", label: "Disable, unlock and end sessions", sensitive: true }] },
  { area: "Plans", items: [{ key: "plans.view", label: "View plans" }, { key: "plans.manage", label: "Create and edit drafts" }, { key: "plans.publish", label: "Publish and archive", sensitive: true }] },
  { area: "Subscriptions", items: [{ key: "subscriptions.view", label: "View subscriptions" }, { key: "subscriptions.manage", label: "Change, extend and cancel", sensitive: true }] },
  { area: "Billing", items: [{ key: "billing.view", label: "View transactions and invoices" }, { key: "billing.refund", label: "Refund and retry payments", sensitive: true }] },
  { area: "Coupons", items: [{ key: "coupons.view", label: "View coupons" }, { key: "coupons.manage", label: "Create, edit and disable" }] },
  { area: "Modules and flags", items: [{ key: "features.view", label: "View modules and flags" }, { key: "features.manage", label: "Change availability and rollout", sensitive: true }] },
  { area: "Integrations", items: [{ key: "integrations.view", label: "View providers" }, { key: "integrations.manage", label: "Change credentials and webhooks", sensitive: true }] },
  { area: "Content", items: [{ key: "content.view", label: "View email templates and announcements" }, { key: "content.manage", label: "Edit and publish" }] },
  { area: "Operations", items: [{ key: "operations.view", label: "View health, jobs and webhooks" }, { key: "operations.manage", label: "Retry, cancel and replay", sensitive: true }] },
  { area: "Support", items: [{ key: "support.view", label: "View tickets" }, { key: "support.manage", label: "Reply, assign and add notes" }, { key: "support.access", label: "Request temporary access", sensitive: true }] },
  { area: "Administration", items: [{ key: "admins.view", label: "View administrators and roles" }, { key: "admins.manage", label: "Invite, suspend and edit roles", sensitive: true }, { key: "audit.view", label: "View audit logs" }] },
  { area: "Settings", items: [{ key: "settings.view", label: "View platform settings" }, { key: "settings.manage", label: "Change ordinary settings" }, { key: "settings.security", label: "Change security and destructive settings", sensitive: true }] },
];
