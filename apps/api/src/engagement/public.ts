// Engagement's public interface for other API contexts. Import only from here.
export { taskAssignedEvent, taskCompletedEvent, type TaskAssignedPayloadV1, type TaskCompletedPayloadV1 } from "./events.js";
// Automation creates tasks and logs notes through `Tasks.createFor` and `Activities.noteFor`.
export { Tasks } from "./tasks.js";
export { Activities } from "./activities.js";
export { recordsWithTaskDue } from "./due.js";

// Conversations adds emails to record timelines through `timeline-source` participants.
export { TimelineSources, type TimelineEmail, type TimelineSource, type TimelineTargets } from "./timeline-source.js";
