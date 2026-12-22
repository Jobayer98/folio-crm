// Conversations' public interface. Other contexts import only from here.
// Notifications turns conversation events into notifications for the assignee (BR-NTF-001).
export {
  conversationAssignedEvent,
  messageReceivedEvent,
  type ConversationAssignedPayloadV1,
  type MessageReceivedPayloadV1,
} from "./events.js";
