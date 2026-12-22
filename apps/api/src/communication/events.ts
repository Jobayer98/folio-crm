import { outbox, type Transaction } from "../platform/public.js";

/** EVT-communication.message-received.v1: a message from a mailbox was stored in a conversation. */
export const messageReceivedEvent = { type: "communication.message-received", version: 1 } as const;
export interface MessageReceivedPayloadV1 {
  conversationId: string;
  messageId: string;
  inboxId: string | null;
  matched: boolean;
  /** Who the conversation was assigned to when the message arrived, if anyone. */
  assigneeMembershipId: string | null;
  /** True when the message started the conversation; a reply to a stored one is false. */
  newConversation: boolean;
}

/** EVT-communication.conversation-assigned.v1: a conversation's assignee changed, to a member or to nobody. */
export const conversationAssignedEvent = { type: "communication.conversation-assigned", version: 1 } as const;
export interface ConversationAssignedPayloadV1 {
  conversationId: string;
  fromMembershipId: string | null;
  toMembershipId: string | null;
}

export async function messageReceived(tx: Transaction, payload: MessageReceivedPayloadV1) {
  await outbox.add(tx, { ...messageReceivedEvent, payload: { ...payload }, actorMembershipId: null });
}

export async function conversationAssigned(tx: Transaction, payload: ConversationAssignedPayloadV1, actorMembershipId: string | null) {
  await outbox.add(tx, { ...conversationAssignedEvent, payload: { ...payload }, actorMembershipId });
}
