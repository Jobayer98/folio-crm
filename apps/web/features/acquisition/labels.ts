import type { AttributionKey, MappingRule, MappingTarget, Transform } from "@folio/contracts/acquisition";
import { ApiFailure, failureMessage, regions } from "../tenancy/public";
import type { CaptureForm } from "./api";

export const sourceStatusLabel: Record<string, { label: string; tone: "success" | "warning" | "neutral" | "danger" }> = {
  DRAFT: { label: "Not active", tone: "neutral" },
  ACTIVE: { label: "Active", tone: "success" },
  PAUSED: { label: "Paused", tone: "warning" },
  ARCHIVED: { label: "Archived", tone: "neutral" },
};

export const attributionLabel: Record<AttributionKey, string> = {
  campaign: "Campaign",
  adSet: "Ad set",
  ad: "Ad",
  clickId: "Click ID",
  landingUrl: "Landing page",
  referrer: "Referrer",
  utmSource: "UTM source",
  utmMedium: "UTM medium",
  utmCampaign: "UTM campaign",
  utmTerm: "UTM term",
  utmContent: "UTM content",
};

const leadLabel: Record<string, string> = {
  firstName: "First name",
  lastName: "Last name",
  fullName: "First and last name",
  companyName: "Company name",
  email: "Email",
  phone: "Phone",
  submittedAt: "Sent at",
  consentTextRef: "Consent wording",
};

export function targetLabel(target: string) {
  if (target.startsWith("attribution.")) return attributionLabel[target.slice("attribution.".length) as AttributionKey] ?? target;
  return leadLabel[target] ?? target;
}

const regionName = (code: string) => regions().find((option) => option.value === code)?.label ?? code;

function stepText(step: Transform): string {
  switch (step.op) {
    case "trim":
      return "trim";
    case "collapseSpaces":
      return "single spaces";
    case "lowercase":
      return "lowercase";
    case "phone":
      return step.region ? `read as a ${regionName(step.region)} number without a country code` : "read with the workspace's phone country";
    case "mapValue":
      return `${Object.keys(step.table).length} value replacements${step.otherwise === "empty" ? ", others left empty" : ""}`;
    case "default":
      return `"${step.value}" when empty`;
    case "truncate":
      return `cut to ${step.length} characters`;
  }
}

/** A rule's clean-up in words, as the section and the mapping dialog show it. */
export function cleanUpText(rule: Pick<MappingRule, "to" | "transforms">) {
  const steps = (rule.transforms ?? []).map(stepText);
  if (rule.to === "fullName") steps.push("the last word is the last name");
  if (rule.to.startsWith("attribution.")) steps.push("kept with the submission, not on the lead");
  if (!steps.length) return "As sent";
  const text = steps.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const issueText: Record<string, string> = {
  PATH_NOT_SCALAR: "The incoming field holds a list or an object, not a value.",
  LAST_NAME_MISSING: "No last name, so no lead would be created.",
  EMAIL_OR_PHONE_MISSING: "No email or phone, so no lead would be created.",
  EMAIL_INVALID: "The email address is not valid.",
  PHONE_INVALID: "The phone number is not valid.",
  FIELD_TOO_LONG: "The value is too long.",
  PATH_MISSING: "Not in the example.",
  VALUE_NOT_IN_TABLE: "Not one of the replaced values; kept as sent.",
  DATE_INVALID: "Not a date and time, so it is left out.",
  TRUNCATED: "Too long; cut to the allowed length.",
};
export const mappingIssueText = (code: string) => issueText[code] ?? "Check this field.";

const rejectionText: Record<string, string> = {
  PATH_NOT_SCALAR: "A mapped field held a list or an object, so no lead was created.",
  LAST_NAME_MISSING: "No last name in the enquiry, so no lead was created.",
  EMAIL_OR_PHONE_MISSING: "No email or phone in the enquiry, so no lead was created.",
  EMAIL_INVALID: "The email address was not valid, so no lead was created.",
  PHONE_INVALID: "The phone number was not valid, so no lead was created.",
  FIELD_TOO_LONG: "A value was too long, so no lead was created.",
  PAYLOAD_NOT_JSON: "The enquiry was not a JSON object, so no lead was created.",
  SPAM_SUSPECTED: "Looked like spam, so no lead was created. The visitor saw the normal message.",
  CONSENT_MISSING: "Sent without the required consent, so no lead was created.",
};
/** Why a submission created no lead, in words; the codes are Acquisition §11's closed list. */
export const rejectionReason = (code: string | null) => (code && rejectionText[code]) ?? "No lead was created.";

const commandText: Record<string, string> = {
  SOURCE_EXISTS: "This connection already has lead capture. The page has been refreshed.",
  SOURCE_NOT_SUPPORTED: "This connection's forms are set up from the provider.",
  CONNECTION_REVOKED: "This connection was disconnected.",
  CONNECTION_NOT_ACTIVE: "The connection is not receiving. Reconnect it first.",
  OWNER_INACTIVE: "Choose an active member of this workspace.",
  MAPPING_INCOMPLETE: "Map a last name and an email or phone first.",
  MAPPING_INVALID: "Check the highlighted fields and try again.",
  FORM_INVALID: "Check the highlighted parts of the form and try again.",
  INVALID_TRANSITION: "Lead capture changed since the page loaded. The latest state is shown.",
};

/** Words for a failed lead capture command; codes this feature owns first, then the shared ones. */
export function captureFailure(error: unknown) {
  if (error instanceof ApiFailure && Object.hasOwn(commandText, error.code)) return commandText[error.code] as string;
  return failureMessage(error);
}

/** The last seven days of a form in one line. */
export function lastSevenDaysText({ created, spam, otherRejected }: CaptureForm["lastSevenDays"]) {
  if (created + spam + otherRejected === 0) return "Nothing in the last 7 days";
  const parts = [`${created} ${created === 1 ? "lead" : "leads"} in the last 7 days`];
  if (spam) parts.push(`${spam} stopped as spam`);
  if (otherRejected) parts.push(`${otherRejected} rejected`);
  return parts.join(", ");
}

/** The Folio fields the mapping dialog offers, in its order. Attribution keys follow. */
export const leadRows: { target: MappingTarget; transforms: Transform[] }[] = [
  { target: "fullName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
  { target: "firstName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
  { target: "lastName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
  { target: "companyName", transforms: [{ op: "trim" }, { op: "collapseSpaces" }] },
  { target: "email", transforms: [{ op: "trim" }, { op: "lowercase" }] },
  { target: "phone", transforms: [{ op: "phone" }] },
  { target: "submittedAt", transforms: [{ op: "trim" }] },
  { target: "consentTextRef", transforms: [{ op: "trim" }] },
];

/** Who a source's or form's new leads go to. */
export const newLeadsGoTo = ({ ownerSetting, defaultOwner }: { ownerSetting: string; defaultOwner: { name: string } | null }) =>
  ownerSetting === "ROUTING" ? "Whoever the routing rules choose" : (defaultOwner?.name ?? "Nobody (unassigned)");
