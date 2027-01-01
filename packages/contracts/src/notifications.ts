import { z } from "zod";

/** The closed list of kinds (BR-NTF-001). */
export const notificationKinds = [
  "LEAD_ASSIGNED",
  "DEAL_ASSIGNED",
  "TASK_ASSIGNED",
  "IMPORT_FINISHED",
  "EXPORT_READY",
  "INTEGRATION_ATTENTION",
  "CONVERSATION_ASSIGNED",
  "CONVERSATION_REPLY",
  "AUTOMATION_NOTICE",
  "AUTOMATION_PAUSED",
  "QUOTE_STATUS_CHANGED",
  "MEETING_REMINDER",
  "SLA_WARNING",
  "SLA_BREACHED",
] as const;
export type NotificationKind = (typeof notificationKinds)[number];
/** Kinds a member cannot turn off (BR-NTF-004). */
export const mandatoryNotificationKinds: readonly NotificationKind[] = ["INTEGRATION_ATTENTION", "AUTOMATION_PAUSED"];

const uuid = z.uuid("Use a valid ID.");

export const listNotificationsQuery = z.strictObject({
  unreadOnly: z.enum(["true", "false"], "Use true or false.").optional(),
  /** Only rows created after this instant: the polling fallback (BR-NTF-007). */
  since: z.iso.datetime({ offset: true, message: "Use an ISO 8601 date and time." }).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/, "Use a whole number from 1 to 50.")
    .transform(Number)
    .refine((value) => value <= 50, "Use a whole number from 1 to 50.")
    .optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuery>;

/** Mark some (at most 100) or all of the caller's notifications as read. */
export const markNotificationsReadInput = z.union([
  z.strictObject({ ids: z.array(uuid).min(1, "Choose at least one notification.").max(100, "Mark at most 100 at a time.") }),
  z.strictObject({ all: z.literal(true) }),
]);
export type MarkNotificationsReadInput = z.infer<typeof markNotificationsReadInput>;

/** Some kinds, each on or off; kinds left out keep their setting. */
export const updateNotificationPreferencesInput = z.strictObject({
  preferences: z
    .array(z.strictObject({ kind: z.enum(notificationKinds, "Choose a notification kind."), enabled: z.boolean() }))
    .min(1, "Change at least one kind.")
    .max(notificationKinds.length)
    .refine((list) => new Set(list.map((item) => item.kind)).size === list.length, "List each kind once."),
});
export type UpdateNotificationPreferencesInput = z.infer<typeof updateNotificationPreferencesInput>;
