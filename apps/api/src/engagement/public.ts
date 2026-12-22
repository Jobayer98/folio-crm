// Engagement's public interface for other API contexts. Import only from here.
export { taskAssignedEvent, type TaskAssignedPayloadV1 } from "./events.js";

// Conversations adds emails to record timelines through `timeline-source` participants.
export { TimelineSources, type TimelineEmail, type TimelineSource, type TimelineTargets } from "./timeline-source.js";
