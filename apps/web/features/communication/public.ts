// Conversations' public interface for routes.
export { InboxesSettings, InboxesSkeleton, inboxesDescription } from "./inboxes-settings";
export { MyMailbox, MyMailboxSkeleton } from "./my-mailbox";
export { Inbox, InboxSkeleton } from "./inbox";

export { TicketConversation } from "./ticket-conversation";
export { RecordEmails } from "./record-emails";
export { ConsentPanel } from "./consent-panel";
// The shared inboxes, for settings elsewhere that name one.
export { useInboxes } from "./queries";
// For a page that starts an email of its own, such as a quote with its PDF.
export { NewEmailDialog } from "./email-composer";
export { useSendingAccounts } from "./queries";
