// Conversations' public interface. Other contexts import only from here.
// Notifications turns conversation events into notifications for the assignee (BR-NTF-001).
export {
  conversationAssignedEvent,
  messageReceivedEvent,
  type ConversationAssignedPayloadV1,
  type MessageReceivedPayloadV1,
} from "./events.js";

// Automation finds the lead or contact a received message is from through `linkedRecord`.
export { linkedRecord } from "./references.js";

// Support turns conversations into tickets, follows them through `conversation-observer`, and keeps a setting per inbox.
export { ConversationObservers, type ConversationObserver } from "./observers.js";
export { conversationFacts, inboxExists, lockConversation, visibleConversationIds, type ConversationFacts } from "./references.js";

// The header's search asks Conversations for matching conversations inside the member's scope.
export { Conversations } from "./inbox.js";

// The team report reads how soon each member first answers.
export { ConversationReports } from "./reports.js";

// Whether a contact or lead agreed to messages on a channel, and changes that no member made, such as an unsubscribe link.
export { consentOf, setConsent, type ConsentPerson } from "./consent.js";
