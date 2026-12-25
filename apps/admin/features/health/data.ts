import { Activity, AppWindow, CircleCheck, CircleHelp, CircleX, Cpu, Database, Eye, Mail, Search, TriangleAlert, Webhook, Wrench, Zap } from "lucide-react";
import type { Schema } from "../../lib/api";
import { sentence } from "../../lib/format";

export type Health = Schema["OperatorHealth"];
export type Component = Schema["OperatorHealthComponent"];
export type Incident = Schema["OperatorIncidentSummary"];

export const states = {
  OPERATIONAL: { label: "Operational", tone: "success", icon: CircleCheck },
  DEGRADED: { label: "Degraded", tone: "warning", icon: TriangleAlert },
  DOWN: { label: "Down", tone: "danger", icon: CircleX },
  UNKNOWN: { label: "Not measured", tone: "neutral", icon: CircleHelp },
} as const;
export const incidentStates = {
  INVESTIGATING: { label: "Investigating", tone: "danger", icon: Search },
  IDENTIFIED: { label: "Identified", tone: "warning", icon: Wrench },
  MONITORING: { label: "Monitoring", tone: "info", icon: Eye },
  RESOLVED: { label: "Resolved", tone: "success", icon: CircleCheck },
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

const reasons: Record<string, string> = {
  NO_SIGN_OF_LIFE: "No process has reported for 90 seconds",
  JOBS_LATE: "Jobs wait longer than 5 minutes",
  SLOW: "Answers take longer than 2 seconds",
  TIMEOUT: "No answer in time",
  UPSTREAM_ERROR: "The connection failed",
  DELIVERIES_FAIL: "Many deliveries of the last hour failed",
  DELIVERIES_LATE: "Deliveries wait longer than 15 minutes",
};
export const reasonText = (code: string) => reasons[code] ?? (/^HTTP_\d+$/.test(code) ? `Answered ${code.replace("_", " ")}` : /^[A-Z_]+$/.test(code) ? sentence(code) : code);
