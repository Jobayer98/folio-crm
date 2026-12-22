import { activityTargetTypes, activityTypes, reminderCancelReasons, reminderStatuses, taskPriorities, taskStatuses } from "@folio/contracts/engagement";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/engagement/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/engagement, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
const nullableInstant = { type: String, format: "date-time", nullable: true } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const type = { type: String, enum: [...activityTypes] } as const;
const subject = { type: String, minLength: 1, maxLength: 200 } as const;
const description = { type: String, nullable: true, maxLength: 5000 } as const;

export class ActivityTarget {
  @ApiProperty({ type: String, enum: [...activityTargetTypes] }) type!: string;
  @ApiProperty(uuid) id!: string;
}
export class Activity {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(type) type!: string;
  @ApiProperty(subject) subject!: string;
  @ApiProperty(description) description!: string | null;
  @ApiProperty(instant) occurredAt!: string;
  @ApiProperty({ type: ActivityTarget }) target!: ActivityTarget;
  @ApiProperty(uuid) authorMembershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) authorName!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 100 }) loggedByRule!: string | null;
  @ApiProperty(nullableInstant) archivedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class ActivityResponse {
  @ApiProperty({ type: Activity }) data!: Activity;
}
export class TimelineActivity extends Activity {
  @ApiProperty({ type: Boolean }) fromLead!: boolean;
}
/** An email of a conversation linked to the record or to one its timeline is composed from. */
export class TimelineEmail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) conversationId!: string;
  @ApiProperty({ type: String, enum: ["INBOUND", "OUTBOUND"] }) direction!: "INBOUND" | "OUTBOUND";
  @ApiProperty({ type: String, maxLength: 500 }) subject!: string;
  @ApiProperty({ type: String, maxLength: 200 }) preview!: string;
  @ApiProperty({
    type: "object",
    nullable: true,
    required: ["address", "name"],
    properties: { address: { type: "string", maxLength: 254 }, name: { type: "string", nullable: true, maxLength: 200 } },
    selfRequired: true,
  } as never)
  correspondent!: { address: string; name: string | null } | null;
  @ApiProperty(instant) occurredAt!: string;
}
export class TimelineResponse {
  @ApiProperty({ type: [TimelineActivity], maxItems: 100 }) data!: TimelineActivity[];
  @ApiProperty({ type: [TimelineEmail], maxItems: 100 }) emails!: TimelineEmail[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
  @ApiProperty({ type: Boolean }) relatedHistoryTruncated!: boolean;
}
export class LogActivityInput {
  @ApiProperty(type) type!: string;
  @ApiProperty(subject) subject!: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiPropertyOptional(instant) occurredAt?: string;
  @ApiProperty({ type: ActivityTarget }) target!: ActivityTarget;
}
export class UpdateActivityInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(type) type?: string;
  @ApiPropertyOptional(subject) subject?: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiPropertyOptional(instant) occurredAt?: string;
}

const title = { type: String, minLength: 1, maxLength: 200 } as const;
const priority = { type: String, enum: [...taskPriorities] } as const;
export class Reminder {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(instant) remindAt!: string;
  @ApiProperty({ type: String, enum: [...reminderStatuses] }) status!: string;
  @ApiProperty({ type: String, nullable: true, enum: [...reminderCancelReasons, null] }) cancelReason!: string | null;
  @ApiProperty(nullableInstant) sentAt!: string | null;
}
export class Task {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(title) title!: string;
  @ApiProperty(description) description!: string | null;
  @ApiProperty(instant) dueAt!: string;
  @ApiProperty(priority) priority!: string;
  @ApiProperty({ type: String, enum: [...taskStatuses] }) status!: string;
  @ApiProperty(nullableInstant) completedAt!: string | null;
  @ApiProperty(nullableInstant) cancelledAt!: string | null;
  @ApiProperty({ type: ActivityTarget }) target!: ActivityTarget;
  @ApiProperty({ type: String, nullable: true, maxLength: 401 }) targetName!: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) assigneeMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) assigneeName!: string | null;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) createdByMembershipId!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) createdByName!: string | null;
  @ApiProperty({ type: [Reminder], maxItems: 20 }) reminders!: Reminder[];
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class TaskResponse {
  @ApiProperty({ type: Task }) data!: Task;
}
export class TaskListResponse {
  @ApiProperty({ type: [Task], maxItems: 100 }) data!: Task[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class CreateTaskInput {
  @ApiProperty(title) title!: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiProperty(instant) dueAt!: string;
  @ApiPropertyOptional(priority) priority?: string;
  @ApiPropertyOptional(uuid) assigneeMembershipId?: string;
  @ApiProperty({ type: ActivityTarget }) target!: ActivityTarget;
  @ApiPropertyOptional({ type: "array", maxItems: 5, items: { type: "string", format: "date-time" } }) reminders?: string[];
}
export class UpdateTaskInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(title) title?: string;
  @ApiPropertyOptional(description) description?: string | null;
  @ApiPropertyOptional(instant) dueAt?: string;
  @ApiPropertyOptional(priority) priority?: string;
  @ApiPropertyOptional(uuid) assigneeMembershipId?: string;
}
export class TaskTransitionInput {
  @ApiProperty(version) expectedVersion!: number;
}
export class ReminderInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty(instant) remindAt!: string;
}
