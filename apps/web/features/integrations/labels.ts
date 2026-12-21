import type { Connection } from "./api";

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
  MESSAGING: "Messaging",
};

/** What each provider is for, in the list. */
export const providerHint: Record<string, string> = {
  "custom-webhook": "Your website or your own system",
};

/** Plain words for the closed lists of status reasons and error codes; an unknown code is shown as it is. */
const reasons: Record<string, string> = {
  REFRESH_REFUSED: "The provider stopped accepting Folio's access. Reauthorize to resume.",
  PROVIDER_ERRORS: "Several calls to the provider failed in a row. Folio keeps trying.",
  WORKSPACE_SUSPENDED: "The workspace is suspended, so nothing is received.",
  SUBSCRIBE_FAILED: "Folio could not subscribe to the provider's updates.",
  PROCESSING_FAILED: "Processing a delivery kept failing.",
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

/** Neutral monogram until each provider's brand guidelines are checked. */
export const monogram = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join("");
