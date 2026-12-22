import { leadStatuses } from "@folio/contracts/leads";
import type { LeadStatus } from "./api";

// Labels for the status and source values. The lists come from the shared contract (built from the status list, not
// hard-coded per screen); only their wording lives here.

export const statusLabel: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  CONVERTED: "Converted",
  DISQUALIFIED: "Disqualified",
};

/** Badge tone per status: colour always paired with the text. */
export const statusTone: Record<LeadStatus, "neutral" | "accent" | "success" | "danger"> = {
  NEW: "neutral",
  CONTACTED: "accent",
  QUALIFIED: "success",
  CONVERTED: "success",
  DISQUALIFIED: "danger",
};

export const statuses: readonly LeadStatus[] = leadStatuses;
