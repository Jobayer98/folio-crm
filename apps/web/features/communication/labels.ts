import { fileFailure } from "../files/public";
import { ApiFailure } from "../tenancy/public";
import type { ChannelAccount, ConversationCounts, ConversationFilter, ConversationMessage, ConversationStatus, EmailAttachment, Inbox, LinkedRecordType } from "./api";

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
      return account.sync.lastErrorCode ? { label: "Sync failing", tone: "warning" } : { label: "Active", tone: "success" };
  }
}

/** Why the latest sync stopped, in plain words. */
export const syncErrorLabel: Record<NonNullable<ChannelAccount["sync"]["lastErrorCode"]>, string> = {
  GRANT_REFUSED: "Access refused",
  PROVIDER_UNAVAILABLE: "Provider unreachable",
  PROVIDER_DISABLED: "Paused by Folio for now",
  NO_ADAPTER: "Provider not supported yet",
  CURSOR_INVALID: "Sync position lost",
};

/** How far behind a mailbox is, rounded down to the largest whole unit. */
export function lagText(seconds: number) {
  if (seconds < 60) return "under a minute";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h`;
  const days = Math.floor(seconds / 86_400);
  return days === 1 ? "1 day" : `${days} days`;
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

export const conversationStatusLabel: Record<ConversationStatus, string> = { OPEN: "Open", PENDING: "Pending", CLOSED: "Closed" };
export const conversationStatusTone: Record<ConversationStatus, Tone | "info"> = { OPEN: "info", PENDING: "warning", CLOSED: "neutral" };

/** The inbox's views. Every view but Closed holds open and pending conversations, as the counts do. */
export const inboxViews = [
  { id: "mine", label: "Mine", count: "mine", filter: { assignee: "me", status: "OPEN,PENDING" } },
  { id: "unassigned", label: "Unassigned", count: "unassigned", filter: { assignee: "none", status: "OPEN,PENDING" } },
  { id: "unmatched", label: "Unmatched", count: "unmatched", filter: { matched: "false", status: "OPEN,PENDING" } },
  { id: "open", label: "All open", count: "open", filter: { status: "OPEN,PENDING" } },
  { id: "closed", label: "Closed", count: null, filter: { status: "CLOSED" } },
] as const satisfies ReadonlyArray<{ id: string; label: string; count: keyof ConversationCounts | null; filter: ConversationFilter }>;
export type InboxView = (typeof inboxViews)[number]["id"];

/** What each view says when it holds nothing. */
export const emptyView: Record<InboxView, { title: string; body: string }> = {
  mine: { title: "Nothing waiting for you", body: "Conversations assigned to you show here." },
  unassigned: { title: "Everything is assigned", body: "New conversations nobody has taken yet show here." },
  unmatched: { title: "No unknown senders", body: "Email from people who are not in Folio yet shows here, to link or turn into a lead." },
  open: { title: "No open conversations", body: "Email that reaches your inboxes and mailboxes shows here." },
  closed: { title: "No closed conversations", body: "Conversations you close move here." },
};

export const recordTypeLabel: Record<LinkedRecordType, string> = { CONTACT: "Contact", LEAD: "Lead", COMPANY: "Company" };

/** Where a linked record's page is, under the workspace. */
export const recordPath: Record<LinkedRecordType, string> = { CONTACT: "/contacts", LEAD: "/leads", COMPANY: "/companies" };

export const messageStatusLabel: Record<NonNullable<ConversationMessage["status"]>, string> = {
  QUEUED: "Queued",
  SENDING: "Sending",
  SENT: "Sent",
  DELIVERED: "Delivered",
  FAILED: "Not sent",
};

/** Why an email was not sent, in plain words. */
const sendFailures: Record<string, string> = {
  PROVIDER_UNAVAILABLE: "The mail provider did not answer.",
  GRANT_REFUSED: "The mailbox needs to be connected again.",
  ACCOUNT_INACTIVE: "The mailbox is paused, disconnected or needs attention.",
  NOT_ALLOWED: "Its author may no longer send from this mailbox.",
  REFUSED: "The mail provider refused this email. Check its recipients.",
  PROVIDER_DISABLED: "Folio has switched this mail provider off for now. Send it again later.",
  NO_ADAPTER: "Sending is not supported for this mailbox yet.",
  BOUNCED: "It came back: the recipient's mail server refused it.",
  SEND_CANCELLED: "Folio's support team stopped this email before it was sent. You can send it again.",
  WORKSPACE_SUSPENDED: "The workspace was suspended while this email waited. You can send it again.",
  ATTACHMENT_MISSING: "One of its files was deleted or blocked. Write it again and attach the file once more.",
};
/** Where an email's file is; nothing is said of one that is ready. */
export const attachmentStatus: Record<EmailAttachment["status"], { label: string; tone: Tone | "info" } | null> = {
  READY: null,
  WAITING: { label: "Fetching…", tone: "info" },
  CHECKING: { label: "Checking…", tone: "info" },
  BLOCKED: { label: "Blocked: malware found", tone: "danger" },
  REFUSED: { label: "Not kept", tone: "neutral" },
  TOO_LARGE: { label: "Too large", tone: "neutral" },
  NO_ROOM: { label: "Storage full", tone: "warning" },
  FAILED: { label: "Not available", tone: "warning" },
  UNAVAILABLE: { label: "Not available", tone: "neutral" },
  DELETED: { label: "Deleted", tone: "neutral" },
};

/** Why a file of an email can't be downloaded, and what the reader can do. */
export const attachmentNote: Partial<Record<EmailAttachment["status"], string>> = {
  BLOCKED: "Its content was deleted. Tell whoever sent it.",
  REFUSED: "Folio doesn't keep this type of file. Open the email in the mailbox to get it.",
  TOO_LARGE: "Open the email in the mailbox to get it.",
  NO_ROOM: "Free some of the workspace's file storage, then fetch it again.",
  FAILED: "It could not be fetched from the mailbox or checked for malware.",
  UNAVAILABLE: "This server keeps no files. Open the email in the mailbox to get it.",
};
export const attachmentFailure = (error: unknown) => ({
  ...fileFailure(error),
  ...(error instanceof ApiFailure && error.code === "ATTACHMENT_NOT_FAILED" ? { message: "This file is already being fetched. Its latest state is shown." } : {}),
});

export const sendFailure = (code: string | null) => (code && sendFailures[code]) || "Something went wrong while sending.";
