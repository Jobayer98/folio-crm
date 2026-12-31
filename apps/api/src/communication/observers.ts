import { type Participants, type Transaction, defineKind } from "../platform/public.js";

/**
 * B2 kind `conversation-observer`: what a higher module does when a conversation goes on. Every method runs in the unit
 * of work that stores the change, so both are kept or neither. It may be called again for the same message, so an
 * observer decides on its own state, never on being called once.
 */
export interface ConversationObserver {
  /** A member's email to the customer went out, from Folio or from the mailbox itself; then the author is not known. */
  onPublicReply(tx: Transaction, reply: { workspaceId: string; conversationId: string; authorMembershipId: string | null }): Promise<void>;
  /** An email from outside was stored. */
  onInboundMessage(tx: Transaction, message: { workspaceId: string; conversationId: string }): Promise<void>;
  /** A member linked the conversation to a contact. */
  onContactLinked(tx: Transaction, link: { workspaceId: string; conversationId: string }): Promise<void>;
}

export const ConversationObservers = defineKind<ConversationObserver>("conversation-observer", { owner: "communication" });

/** Calls every observer in turn. A failure ends the unit of work, which is then tried again as a whole. */
export async function tellObservers(participants: Participants, tell: (observer: ConversationObserver) => Promise<void>) {
  for (const { impl } of participants.list(ConversationObservers)) await tell(impl);
}
