import type { ChannelConsent, ConsentEvent, PersonConsent, SetConsentBody } from "./api";

type Channel = ChannelConsent["channel"];
type Status = ChannelConsent["status"];

export const consentChannelLabel: Record<Channel, string> = { EMAIL: "Marketing email", WHATSAPP: "WhatsApp" };
export const consentStatusLabel: Record<Status, string> = { SUBSCRIBED: "Subscribed", UNSUBSCRIBED: "Unsubscribed", UNKNOWN: "Unknown" };
export const consentStatusTone: Record<Status, "success" | "danger" | "outline"> = { SUBSCRIBED: "success", UNSUBSCRIBED: "danger", UNKNOWN: "outline" };

const origins: Record<Exclude<ConsentEvent["source"], "MEMBER">, string> = {
  FORM: "Web form",
  IMPORT: "Import",
  UNSUBSCRIBE_LINK: "Unsubscribe link",
  KEYWORD: "Reply by message",
  BOOKING: "Booking page",
  MERGE: "Merging contacts",
  CONVERSION: "Converted lead",
};

/** What a state came from, and the member behind it when there is one. */
export function consentOrigin({ source, changedBy }: Pick<ConsentEvent, "source" | "changedBy">): string {
  if (source === "MEMBER") return `Recorded by ${changedBy?.name ?? "a member"}`;
  return changedBy ? `${origins[source]}, by ${changedBy.name}` : origins[source];
}

/**
 * What the member chose, with the version they chose it against. A refresh behind the dialog does not move that version,
 * so a change made meanwhile is refused by the server instead of overwritten.
 */
export type ConsentDraft = Partial<Record<Channel, { status: Status; expectedVersion: number }>>;

export function chooseConsent(draft: ConsentDraft, { channel, status: current, version }: ChannelConsent, status: Status): ConsentDraft {
  const { [channel]: _before, ...rest } = draft;
  return status === current ? rest : { ...rest, [channel]: { status, expectedVersion: version } };
}

/** What to send, or null when the member changed nothing. */
export function consentBody(draft: ConsentDraft, channels: PersonConsent["channels"]): SetConsentBody | null {
  const changes = channels.flatMap(({ channel }) => {
    const chosen = draft[channel];
    return chosen ? [{ channel, ...chosen }] : [];
  });
  return changes.length ? { changes } : null;
}
