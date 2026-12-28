import type { Schema } from "../lib/api";
import { bytes, number } from "../lib/format";

type Limit = Schema["OperatorBusinessUsageItem"]["key"];

/** What a plan limits, as far as people can use it already. */
export const usageLabels: Partial<Record<Limit, string>> = {
  seats: "Members",
  storage_bytes: "Storage",
  automation_rules: "Active automation rules",
  api_keys: "API keys",
  campaign_emails_month: "Campaign emails this month",
  whatsapp_conversations_month: "WhatsApp conversations this month",
  ai_credits_month: "AI credits this month",
  automation_runs_hour: "Automation runs an hour",
  automation_history_days: "Automation history in days",
};
export const usageText = (key: Limit, value: number) => (key === "storage_bytes" ? bytes(value) : number(value));
