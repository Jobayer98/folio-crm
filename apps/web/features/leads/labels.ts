import { leadSources, leadStatuses } from "@folio/contracts/leads";
import type { LeadSource, LeadStatus } from "./api";

// Labels for the status and source values. The lists come from the shared contract (Leads §J: built from the status
// list, not hard-coded per screen); only their wording lives here.

export const statusLabel: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  CONVERTED: "Converted",
  DISQUALIFIED: "Disqualified",
};

/** Badge tone per status: colour always paired with the text (Leads §J). */
export const statusTone: Record<LeadStatus, "neutral" | "accent" | "success" | "danger"> = {
  NEW: "neutral",
  CONTACTED: "accent",
  QUALIFIED: "success",
  CONVERTED: "success",
  DISQUALIFIED: "danger",
};

export const sourceLabel: Record<LeadSource, string> = {
  WEBSITE: "Website",
  REFERRAL: "Referral",
  PHONE: "Phone",
  EMAIL: "Email",
  WALK_IN: "Walk-in",
  EVENT: "Event",
  SOCIAL_MEDIA: "Social media",
  ADVERTISING: "Advertising",
  PARTNER: "Partner",
  OTHER: "Other",
};

export const statuses: readonly LeadStatus[] = leadStatuses;
export const sourceOptions = leadSources.map((value) => ({ value, label: sourceLabel[value] }));
