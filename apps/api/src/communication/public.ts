// Conversations' public interface. Other contexts import only from here.
// Notifications turns conversation events into notifications for the assignee (BR-NTF-001).
export {
  conversationAssignedEvent,
  messageReceivedEvent,
  type ConversationAssignedPayloadV1,
  type MessageReceivedPayloadV1,
} from "./events.js";

// The header's search asks Conversations for matching conversations inside the member's scope.
export { Conversations } from "./inbox.js";
