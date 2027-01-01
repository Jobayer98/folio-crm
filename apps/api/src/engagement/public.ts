// Engagement's public interface for other API contexts. Import only from here.
export { taskAssignedEvent, taskCompletedEvent, type TaskAssignedPayloadV1, type TaskCompletedPayloadV1 } from "./events.js";
// Automation creates tasks and logs notes through `Tasks.createFor` and `Activities.noteFor`.
export { Tasks } from "./tasks.js";
export { Activities } from "./activities.js";
export { recordsWithTaskDue } from "./due.js";
// Calendar shows meetings by the records they are about, under the same visibility, and dates them the same way.
export { assertTargetVisible, describeTargets, type RecordTarget, type TargetNames } from "./targets.js";
export { formatDue } from "./when.js";

// Conversations adds emails to record timelines through `timeline-source` participants.
export { TimelineSources, type TimelineEmail, type TimelineSource, type TimelineTargets } from "./timeline-source.js";
/** Each member's activities and tasks for the team report. */
export { EngagementReports, type MemberActivities, type MemberTasks } from "./reports.js";
