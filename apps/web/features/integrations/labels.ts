import type { Connection, Delivery, WebhookAttempt } from "./api";

type Tone = "success" | "warning" | "danger" | "neutral" | "outline";

export const statusLabel: Record<Connection["status"], { label: string; tone: Tone }> = {
  ACTIVE: { label: "Active", tone: "success" },
  ERROR: { label: "Failing", tone: "danger" },
  NEEDS_REAUTH: { label: "Needs reauthorization", tone: "warning" },
  SUSPENDED: { label: "Suspended", tone: "neutral" },
  REVOKED: { label: "Disconnected", tone: "outline" },
};

export const categoryLabel: Record<string, string> = {
  LEAD_SOURCE: "Lead source",
  MAILBOX: "Mailbox",
  CALENDAR: "Calendar",
  MESSAGING: "Messaging",
};

/** What each provider is for, in the list. */
export const providerHint: Record<string, string> = {
  "custom-webhook": "Your website or your own system",
  "google-calendar": "Members connect their own in Calendar",
  "microsoft-calendar": "Members connect their own in Calendar",
};

/** Plain words for the closed lists of status reasons and error codes; an unknown code is shown as it is. */
const reasons: Record<string, string> = {
  REFRESH_REFUSED: "The provider stopped accepting Folio's access. Reauthorize to resume.",
  PROVIDER_ERRORS: "Several calls to the provider failed in a row. Folio keeps trying.",
  WORKSPACE_SUSPENDED: "The workspace is suspended, so nothing is received.",
  SUBSCRIBE_FAILED: "Folio could not subscribe to the provider's updates.",
  PROCESSING_FAILED: "Processing a delivery kept failing.",
  SYNC_FAILED: "Syncing with the account failed. Folio keeps trying.",
};
export const reasonText = (code: string | null) => (code ? (reasons[code] ?? code) : null);

/** What each permission in a connection's ceiling lets it do. */
const abilities: Record<string, string> = {
  "leads.create": "create leads",
  "leads.assign": "assign them to a member",
};
export function abilityText(ceiling: readonly string[]) {
  const words = ceiling.map((permission) => abilities[permission] ?? permission);
  if (words.length === 0) return "Nothing";
  const text = words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
  return `${text?.charAt(0).toUpperCase()}${text?.slice(1)}`;
}

/** What an API key may do, by record type: "Leads: create, read. Contacts: create." */
export function keyAbilityText(ceiling: readonly string[]) {
  const verbs = ["create", "read", "update", "assign"];
  return [["leads", "Leads"], ["contacts", "Contacts"], ["companies", "Companies"]]
    .map(([type, label]) => ({ label, held: verbs.filter((verb) => ceiling.includes(`${type}.${verb}`)) }))
    .filter(({ held }) => held.length > 0)
    .map(({ label, held }) => `${label}: ${held.join(", ")}`)
    .join(". ");
}

/** Neutral monogram until each provider's brand guidelines are checked. */
export const monogram = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");

export const deliveryStatus: Record<Delivery["status"], { label: string; tone: Tone }> = {
  RECEIVED: { label: "Waiting", tone: "neutral" },
  PROCESSED: { label: "Processed", tone: "success" },
  REJECTED: { label: "Rejected", tone: "warning" },
  FAILED: { label: "Failed", tone: "danger" },
};

/** Why a delivery was rejected or failed, in plain words; an unknown code is shown as it is. */
const deliveryErrors: Record<string, string> = {
  CONNECTION_INACTIVE: "The connection was not receiving when it arrived.",
  NO_CONSUMER: "Nothing in Folio takes this kind of delivery yet.",
  ROUTE_NOT_FOUND: "No connection holds the account it was for.",
  PROCESSING_FAILED: "Processing kept failing. Retry once the cause is fixed.",
  LEAD_NOT_FOUND: "The provider no longer has this lead.",
  ACCOUNT_NOT_FOUND: "No mailbox or calendar in Folio uses this connection.",
  // Lead capture's outcomes (Acquisition §11), recorded on the delivery.
  SOURCE_NOT_CONFIGURED: "Lead capture is not set up for this connection.",
  SOURCE_NOT_ACTIVE: "Lead capture was paused or archived when it arrived.",
  PERMISSION_MISSING: "The connection may not create leads.",
  PAYLOAD_MISSING: "Its content was no longer kept.",
  PAYLOAD_NOT_JSON: "It was not a JSON object.",
  PATH_NOT_SCALAR: "A mapped field held a list or an object.",
  LAST_NAME_MISSING: "No last name, so no lead was created.",
  EMAIL_OR_PHONE_MISSING: "No email or phone, so no lead was created.",
  EMAIL_INVALID: "The email address was not valid.",
  PHONE_INVALID: "The phone number was not valid.",
  FIELD_TOO_LONG: "A value was too long.",
};
export const deliveryErrorText = (code: string | null) => (code ? (deliveryErrors[code] ?? code) : null);

/** The connection page's one-line summary of the last 24 hours. */
export function lastDayText(counts: { received: number; processed: number; rejected: number; failed: number }) {
  if (counts.received === 0) return "Nothing received";
  const parts = [`${counts.received} received`, `${counts.processed} processed`];
  if (counts.rejected) parts.push(`${counts.rejected} rejected`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  return parts.join(" · ");
}

/** The events of outbound webhooks as people say them; the receiver sees their codes. */
export const webhookEventLabel: Record<WebhookAttempt["event"], string> = {
  "lead.created": "Lead created",
  "lead.converted": "Lead converted",
  "contact.created": "Contact created",
  "deal.created": "Deal created",
  "deal.stage-changed": "Deal stage changed",
  "deal.won": "Deal won",
  "deal.lost": "Deal lost",
  "ticket.created": "Ticket created",
  "meeting.booked": "Meeting booked",
  "invoice.paid": "Invoice paid",
  "webhook.test": "Test",
};

export const attemptStatus: Record<WebhookAttempt["status"], { label: string; tone: Tone }> = {
  PENDING: { label: "Waiting", tone: "neutral" },
  DELIVERED: { label: "Delivered", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};

/** Why an attempt failed, in plain words; an unknown code is shown as it is. */
const attemptErrors: Record<string, string> = {
  REFUSED: "The address did not accept it",
  REDIRECTED: "The address redirects, and Folio follows no redirect. Use the final address",
  TIMEOUT: "No answer within 10 seconds",
  UPSTREAM_ERROR: "The address could not be reached",
  RESPONSE_TOO_LARGE: "The answer was too long",
  ADDRESS_DENIED: "The address leads to a private system",
  HOST_NOT_ALLOWED: "The address is not allowed",
  THROTTLED: "Not sent: the address asked Folio to wait, or it failed several times in a row. Try again shortly",
};
export function attemptErrorText(code: string | null, statusCode: number | null) {
  if (!code) return null;
  const text = attemptErrors[code] ?? code;
  return statusCode ? `${text} (HTTP ${statusCode})` : text;
}
