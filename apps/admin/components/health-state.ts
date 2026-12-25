import { Activity, AppWindow, CircleCheck, CircleHelp, CircleX, Cpu, Database, Eye, Mail, Search, TriangleAlert, Webhook, Wrench, Zap } from "lucide-react";

/** How the platform and each part of it can be, wherever that is shown. */
export const states = {
  OPERATIONAL: { label: "Operational", tone: "success", icon: CircleCheck },
  DEGRADED: { label: "Degraded", tone: "warning", icon: TriangleAlert },
  DOWN: { label: "Down", tone: "danger", icon: CircleX },
  UNKNOWN: { label: "Not measured", tone: "neutral", icon: CircleHelp },
} as const;
export const components = {
  api: { label: "API", icon: Activity },
  web: { label: "Web app", icon: AppWindow },
  postgres: { label: "PostgreSQL", icon: Database },
  redis: { label: "Redis", icon: Zap },
  workers: { label: "Workers", icon: Cpu },
  email: { label: "Email delivery", icon: Mail },
  webhooks: { label: "Webhook processing", icon: Webhook },
} as const;
export const incidentStates = {
  INVESTIGATING: { label: "Investigating", tone: "danger", icon: Search },
  IDENTIFIED: { label: "Identified", tone: "warning", icon: Wrench },
  MONITORING: { label: "Monitoring", tone: "info", icon: Eye },
  RESOLVED: { label: "Resolved", tone: "success", icon: CircleCheck },
} as const;
