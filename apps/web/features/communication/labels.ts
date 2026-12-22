import type { ChannelAccount, Inbox } from "./api";

type Tone = "success" | "warning" | "danger" | "neutral" | "outline";

/** A mailbox's state as members read it: its own status first, then whether Folio can still reach the provider. */
export function mailboxState(account: ChannelAccount): { label: string; tone: Tone } {
  if (account.status === "DISCONNECTED") return { label: "Disconnected", tone: "outline" };
  if (account.status === "PAUSED") return { label: "Paused", tone: "neutral" };
  switch (account.connection.status) {
    case "ERROR":
      return { label: "Failing", tone: "danger" };
    case "NEEDS_REAUTH":
      return { label: "Needs reauthorization", tone: "warning" };
    case "SUSPENDED":
      return { label: "Suspended", tone: "neutral" };
    case "REVOKED":
      return { label: "Disconnected", tone: "outline" };
    default:
      return { label: "Active", tone: "success" };
  }
}

export const strategyLabel: Record<Inbox["assignmentStrategy"], string> = {
  UNASSIGNED: "Unassigned",
  ROUND_ROBIN: "Round robin",
};

export const strategyDescription: Record<Inbox["assignmentStrategy"], string> = {
  UNASSIGNED: "New conversations wait until a member takes one.",
  ROUND_ROBIN: "New conversations go to the inbox's members in turn.",
};

/** What Folio keeps from each kind of mailbox, said the same way wherever a mailbox is connected. */
export const storedFrom = {
  SHARED: "A shared mailbox keeps every email it receives, so that the members of its inbox can answer them.",
  PERSONAL: [
    "Folio keeps only email with contacts and leads that are already in Folio. Any other email is never stored.",
    "A kept email is shown to you and to members who can see the contact or lead it belongs to.",
    "Owners and admins can see that your mailbox is connected, and can disconnect it. Leaving the workspace disconnects it.",
  ],
} as const;
