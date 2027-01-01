// Calendar's public interface. Other contexts import only from here.
/** A meeting as stored, for outbound webhooks. */
export { Meetings, type StoredMeeting } from "./meetings.js";
/** Automation starts rules when a visitor books a time. */
export { meetingBookedEvent, type MeetingBookedPayloadV1 } from "./events.js";
