import { z } from "zod";

export const channelAccountKinds = ["PERSONAL", "SHARED"] as const;
export const channelAccountStatuses = ["ACTIVE", "PAUSED", "DISCONNECTED"] as const;
export const assignmentStrategies = ["UNASSIGNED", "ROUND_ROBIN"] as const;

const version = z.number().int().min(1).max(2147483647);
const id = (message: string) => z.string().uuid(message);
const distinct = (ids: readonly string[]) => new Set(ids.map((value) => value.toLowerCase())).size === ids.length;

/** `startMailboxConnection`: a member's own mailbox, or a shared one for an Owner or Admin (BR-COM-001). */
export const startMailboxConnectionInput = z.strictObject({
  provider: z
    .string()
    .max(50)
    .regex(/^[a-z]+(-[a-z]+)*$/, "Choose a provider."),
  kind: z.enum(channelAccountKinds, "Choose a personal or a shared mailbox."),
});
export type StartMailboxConnectionInput = z.infer<typeof startMailboxConnectionInput>;

/** `pauseChannelAccount`, `resumeChannelAccount`, and `disconnectChannelAccount`. */
export const channelVersionInput = z.strictObject({ expectedVersion: version });
export type ChannelVersionInput = z.infer<typeof channelVersionInput>;

/** An inbox's name (BR-COM-002): 1–60 code points after trimming, no control characters. */
export const inboxName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .refine((value) => Array.from(value).length <= 60 && !/[\p{Cc}\p{Cs}]/u.test(value), "Use up to 60 characters without control characters.");

/** `createInbox`. Members and mailboxes are set afterwards. */
export const createInboxInput = z.strictObject({
  name: inboxName,
  teamId: id("Choose a team.").nullable().optional(),
  assignmentStrategy: z.enum(assignmentStrategies, "Choose how new conversations are assigned.").optional(),
});
export type CreateInboxInput = z.infer<typeof createInboxInput>;

/** `updateInbox`: at least one change. */
export const updateInboxInput = z
  .strictObject({
    expectedVersion: version,
    name: inboxName.optional(),
    teamId: id("Choose a team.").nullable().optional(),
    assignmentStrategy: z.enum(assignmentStrategies, "Choose how new conversations are assigned.").optional(),
  })
  .refine((input) => Object.keys(input).length > 1, "Change at least one field.");
export type UpdateInboxInput = z.infer<typeof updateInboxInput>;

/** `setInboxMembers`: the whole list; members must be active. */
export const setInboxMembersInput = z.strictObject({
  expectedVersion: version,
  membershipIds: z.array(id("Choose a member.")).max(1000, "Choose at most 1,000 members.").refine(distinct, "Choose each member once."),
});
export type SetInboxMembersInput = z.infer<typeof setInboxMembersInput>;

/** `setInboxChannels`: the whole list of mailboxes that feed the inbox. */
export const setInboxChannelsInput = z.strictObject({
  expectedVersion: version,
  channelAccountIds: z.array(id("Choose a mailbox.")).max(100, "Choose at most 100 mailboxes.").refine(distinct, "Choose each mailbox once."),
});
export type SetInboxChannelsInput = z.infer<typeof setInboxChannelsInput>;

/** `linkConversation`: one contact, lead or company the member can see (BR-COM-005). */
export const linkConversationInput = z.strictObject({
  recordType: z.enum(["CONTACT", "LEAD", "COMPANY"], "Choose a contact, lead or company."),
  recordId: id("Choose a record."),
});
export type LinkConversationInput = z.infer<typeof linkConversationInput>;
