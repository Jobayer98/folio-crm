/** The sidebar map. The router, the command palette and the shell all read it. */
import { store } from "../store.js";

export const NAV = [
  { id: "general", label: "General", items: [
    { id: "overview", label: "Overview", icon: "layout-dashboard" },
    { id: "businesses", label: "Businesses", icon: "building-2", permission: "businesses.view" },
    { id: "users", label: "Users", icon: "users", permission: "users.view" },
  ] },
  { id: "monetization", label: "Monetization", items: [
    { id: "plans", label: "Plans & Packages", icon: "package", permission: "plans.view" },
    { id: "subscriptions", label: "Subscriptions", icon: "repeat", permission: "subscriptions.view" },
    { id: "billing", label: "Billing & Transactions", icon: "credit-card", permission: "billing.view" },
    { id: "coupons", label: "Coupons & Discounts", icon: "ticket-percent", permission: "coupons.view" },
  ] },
  { id: "platform", label: "Platform Management", items: [
    { id: "modules", label: "Modules & Features", icon: "blocks", permission: "features.view" },
    { id: "flags", label: "Feature Flags", icon: "flag", permission: "features.view" },
    { id: "integrations", label: "Integration Providers", icon: "plug", permission: "integrations.view" },
    { id: "email-templates", label: "System Email Templates", icon: "mail", permission: "content.view" },
    { id: "announcements", label: "Announcements", icon: "megaphone", permission: "content.view" },
  ] },
  { id: "operations", label: "Operations", items: [
    { id: "health", label: "System Health", icon: "heart-pulse", permission: "operations.view" },
    { id: "jobs", label: "Background Jobs", icon: "cpu", permission: "operations.view", count: () => ({ value: store.state.jobs.filter((j) => j.status === "dead").length, tone: "danger", label: "dead-letter jobs" }) },
    { id: "webhooks", label: "Webhook Logs", icon: "webhook", permission: "operations.view" },
    { id: "support", label: "Customer Support", icon: "life-buoy", permission: "support.view", count: () => ({ value: store.state.tickets.filter((t) => t.status === "open").length, tone: "", label: "open tickets" }) },
  ] },
  { id: "administration", label: "Administration", items: [
    { id: "admins", label: "Administrators & Roles", icon: "shield-check", permission: "admins.view" },
    { id: "audit", label: "Audit Logs", icon: "scroll-text", permission: "audit.view" },
    { id: "settings", label: "Platform Settings", icon: "settings", permission: "settings.view" },
  ] },
];

export const NAV_ITEMS = NAV.flatMap((group) => group.items.map((item) => ({ ...item, group: group.label })));
export const navItem = (id) => NAV_ITEMS.find((i) => i.id === id);
