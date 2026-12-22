import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const kinds = ["LEAD_ASSIGNED", "DEAL_ASSIGNED", "TASK_ASSIGNED", "IMPORT_FINISHED", "EXPORT_READY", "INTEGRATION_ATTENTION", "CONVERSATION_ASSIGNED", "CONVERSATION_REPLY"];
const unread = { type: "integer", minimum: 0, maximum: 500 } as const;

export class NotificationSubject {
  @ApiProperty({ type: String, enum: ["lead", "deal", "task", "import", "export", "integration"] }) type!: string;
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 300 }) title!: string;
  @ApiProperty({ type: String, maxLength: 300 }) href!: string;
}
export class NotificationActor {
  @ApiProperty({ type: String, enum: ["MEMBER", "SYSTEM", "INTEGRATION", "AUTOMATION"] }) kind!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) name!: string | null;
}
export class NotificationItem {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: "LEAD_ASSIGNED" | "DEAL_ASSIGNED" | "TASK_ASSIGNED" | "IMPORT_FINISHED" | "EXPORT_READY" | "INTEGRATION_ATTENTION" | "CONVERSATION_ASSIGNED" | "CONVERSATION_REPLY";
  @ApiProperty({ type: NotificationSubject }) subject!: NotificationSubject;
  @ApiProperty({ type: NotificationActor }) actor!: NotificationActor;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) itemCount!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) readAt!: string | null;
}
export class NotificationListResponse {
  @ApiProperty({ type: [NotificationItem] }) data!: NotificationItem[];
  @ApiProperty(unread) unreadCount!: number;
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class UnreadCount {
  @ApiProperty(unread) unreadCount!: number;
}
export class UnreadCountResponse {
  @ApiProperty({ type: UnreadCount }) data!: UnreadCount;
}
export class MarkNotificationsReadInput {
  @ApiProperty({ type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 100, required: false }) ids?: string[];
  @ApiProperty({ type: Boolean, enum: [true], required: false }) all?: true;
}
export class NotificationPreference {
  @ApiProperty({ type: String, enum: kinds }) kind!: "LEAD_ASSIGNED" | "DEAL_ASSIGNED" | "TASK_ASSIGNED" | "IMPORT_FINISHED" | "EXPORT_READY" | "INTEGRATION_ATTENTION" | "CONVERSATION_ASSIGNED" | "CONVERSATION_REPLY";
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ type: Boolean }) mandatory!: boolean;
}
export class NotificationPreferencesResponse {
  @ApiProperty({ type: [NotificationPreference] }) data!: NotificationPreference[];
}
export class NotificationPreferenceChange {
  @ApiProperty({ type: String, enum: kinds }) kind!: string;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
}
export class UpdateNotificationPreferencesInput {
  @ApiProperty({ type: [NotificationPreferenceChange], minItems: 1, maxItems: 6 }) preferences!: NotificationPreferenceChange[];
}
