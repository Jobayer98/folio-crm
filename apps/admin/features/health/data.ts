import type { Schema } from "../../lib/api";
import { sentence } from "../../lib/format";

export type Health = Schema["OperatorHealth"];
export type Component = Schema["OperatorHealthComponent"];
export type Incident = Schema["OperatorIncidentSummary"];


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
