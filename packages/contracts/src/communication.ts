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

export const conversationStatuses = ["OPEN", "PENDING", "CLOSED"] as const;
export type ConversationStatus = (typeof conversationStatuses)[number];

/** Free text in a query: 1–100 code points, no control characters. */
const queryText = z
  .string()
  .trim()
  .min(1, "Enter something to search for.")
  .refine((value) => Array.from(value).length <= 100 && !/[\p{Cc}\p{Cs}]/u.test(value), "Use up to 100 characters without control characters.");

/** Which conversations a list or count covers, always inside the member's conversation scope (BR-COM-006). */
const conversationFilter = {
  inboxId: id("Choose an inbox.").optional(),
  accountId: id("Choose a mailbox.").optional(),
  /** One status, or several separated by commas: `OPEN,PENDING` is every conversation not closed. */
  status: z
    .string()
    .regex(/^(OPEN|PENDING|CLOSED)(,(OPEN|PENDING|CLOSED)){0,2}$/, "Use OPEN, PENDING or CLOSED, separated by commas.")
    .transform((value) => [...new Set(value.split(","))] as ConversationStatus[])
    .optional(),
  assignee: z.union([z.enum(["me", "none"]), id("Choose a member.")], "Use me, none or a member's ID.").optional(),
  matched: z.enum(["true", "false"], "Use true or false.").optional(),
  q: queryText.optional(),
};

/** `listConversations`: newest activity first, 1–50 a page (25 by default). A record filter needs both its type and ID. */
export const listConversationsQuery = z
  .strictObject({
    ...conversationFilter,
    /** A deal stands for its contacts. */
    recordType: z.enum(["CONTACT", "LEAD", "COMPANY", "DEAL"], "Choose a contact, lead, company or deal.").optional(),
    recordId: id("Choose a record.").optional(),
    cursor: z.string().min(1).max(1024).optional(),
    limit: z
      .string()
      .regex(/^[1-9][0-9]?$/, "Use a whole number from 1 to 50.")
      .transform(Number)
      .refine((value) => value <= 50, "Use a whole number from 1 to 50.")
      .optional(),
  })
  .refine((query) => (query.recordType === undefined) === (query.recordId === undefined), {
    message: "Give both the record's type and its ID.",
    path: ["recordId"],
  });
export type ListConversationsQuery = z.infer<typeof listConversationsQuery>;

/** `countConversations`: the counts the inbox's views show, for one inbox or mailbox or for all. */
export const countConversationsQuery = z.strictObject({
  inboxId: conversationFilter.inboxId,
  accountId: conversationFilter.accountId,
});
export type CountConversationsQuery = z.infer<typeof countConversationsQuery>;

/** `listConversationMessages`: the page of messages before a cursor, oldest first. */
export const listConversationMessagesQuery = z.strictObject({ before: z.string().min(1).max(1024) });
export type ListConversationMessagesQuery = z.infer<typeof listConversationMessagesQuery>;

/** `assignConversation`: an active member of the conversation's inbox, its personal mailbox's owner, or nobody. */
export const assignConversationInput = z.strictObject({
  expectedVersion: version,
  assigneeMembershipId: id("Choose a member.").nullable(),
});
export type AssignConversationInput = z.infer<typeof assignConversationInput>;

/** `setConversationStatus`. */
export const setConversationStatusInput = z.strictObject({
  expectedVersion: version,
  status: z.enum(conversationStatuses, "Choose open, pending or closed."),
});
export type SetConversationStatusInput = z.infer<typeof setConversationStatusInput>;

/** An internal note's text (BR-COM-009): 1–10,000 code points of plain text; line breaks and tabs are kept. */
export const noteBody = z
  .string()
  .trim()
  .min(1, "Write the note.")
  .refine((value) => Array.from(value).length <= 10_000, "Use up to 10,000 characters.")
  .refine((value) => !/(?![\t\n\r])[\p{Cc}\p{Cs}]/u.test(value), "Remove control characters.");

/** `addConversationNote`. */
export const addConversationNoteInput = z.strictObject({ body: noteBody });
export type AddConversationNoteInput = z.infer<typeof addConversationNoteInput>;

const plain = (value: string) => !/(?![\t\n\r])[\p{Cc}\p{Cs}]/u.test(value);
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .refine((value) => Array.from(value).length <= max && !/[\p{Cc}\p{Cs}]/u.test(value), `Use up to ${max} characters on one line.`);

const recipient = z.string().trim().toLowerCase().max(254, "Enter a valid email address.").email("Enter a valid email address.");
const recipients = z.array(recipient).max(50, "Send to at most 50 people.");
/** Files on one email, at most. */
export const maxEmailAttachments = 20;
const envelope = {
  /** Files uploaded or copied for this email, in the order they are sent. */
  attachmentIds: z
    .array(id("Choose the files again."))
    .max(maxEmailAttachments, `Attach at most ${maxEmailAttachments} files.`)
    .refine(distinct, "Attach each file once.")
    .optional(),
  fromAccountId: id("Choose the mailbox to send from."),
  to: recipients.min(1, "Enter at least one recipient."),
  cc: recipients.optional(),
  body: z
    .string()
    .trim()
    .min(1, "Write the message.")
    .refine((value) => Array.from(value).length <= 50_000, "Use up to 50,000 characters.")
    .refine(plain, "Remove control characters."),
};
/** BR-COM-008: at most 50 different people altogether. */
const distinctPeople = (input: { to: string[]; cc?: string[] | undefined }, context: z.RefinementCtx) => {
  const all = [...input.to, ...(input.cc ?? [])];
  if (all.length > 50) context.addIssue({ code: "custom", path: ["to"], message: "Send to at most 50 people." });
  if (new Set(all).size !== all.length) context.addIssue({ code: "custom", path: ["to"], message: "Enter each address once." });
};

/** `sendReply`: an email in a conversation. Without a subject it continues the conversation's. */
export const sendReplyInput = z.strictObject({ ...envelope, subject: oneLine(200).optional() }).superRefine(distinctPeople);
export type SendReplyInput = z.infer<typeof sendReplyInput>;

/** `sendNewEmail`: an email that starts a conversation, linked to a record when one is given. */
export const sendNewEmailInput = z
  .strictObject({
    ...envelope,
    subject: oneLine(200).refine((value) => value.length > 0, "Enter a subject."),
    recordType: z.enum(["CONTACT", "LEAD", "COMPANY"], "Choose a contact, lead or company.").optional(),
    recordId: id("Choose a record.").optional(),
  })
  .superRefine((input, context) => {
    distinctPeople(input, context);
    if ((input.recordType === undefined) !== (input.recordId === undefined)) {
      context.addIssue({ code: "custom", path: ["recordId"], message: "Give both the record's type and its ID." });
    }
  });
export type SendNewEmailInput = z.infer<typeof sendNewEmailInput>;

/** `copyFileToAttachment`: a file of a record, copied for an email that is being written. */
export const copyFileToAttachmentInput = z.strictObject({ fileId: id("Choose a file.") });

/** The closed list of merge fields a template may use (BR-COM-010). */
export const mergeFields = [
  "contact.firstName",
  "contact.lastName",
  "contact.fullName",
  "company.name",
  "lead.firstName",
  "lead.lastName",
  "member.fullName",
  "member.email",
  "workspace.name",
] as const;
export type MergeField = (typeof mergeFields)[number];
export const templateVisibilities = ["PERSONAL", "SHARED"] as const;

const templateFields = {
  name: inboxName,
  subject: oneLine(200),
  body: z
    .string()
    .trim()
    .min(1, "Write the message.")
    .refine((value) => Array.from(value).length <= 20_000, "Use up to 20,000 characters.")
    .refine(plain, "Remove control characters."),
  visibility: z.enum(templateVisibilities, "Choose who can use the template."),
};
/** `createTemplate` (BR-COM-010). */
export const createTemplateInput = z.strictObject({ ...templateFields, subject: templateFields.subject.optional() });
export type CreateTemplateInput = z.infer<typeof createTemplateInput>;
/** `updateTemplate`: at least one change. */
export const updateTemplateInput = z
  .strictObject({
    expectedVersion: version,
    name: templateFields.name.optional(),
    subject: templateFields.subject.optional(),
    body: templateFields.body.optional(),
    visibility: templateFields.visibility.optional(),
  })
  .refine((input) => Object.keys(input).length > 1, "Change at least one field.");
export type UpdateTemplateInput = z.infer<typeof updateTemplateInput>;
/** `renderTemplate`: the records whose fields fill it. */
export const renderTemplateInput = z.strictObject({
  contactId: id("Choose a contact.").optional(),
  leadId: id("Choose a lead.").optional(),
  companyId: id("Choose a company.").optional(),
});
export type RenderTemplateInput = z.infer<typeof renderTemplateInput>;

/** `getMessageBody`: remote images only when asked for. */
export const messageBodyQuery = z.strictObject({ images: z.literal("show", "Use show.").optional() });

/** Whose consent is kept, as the API's address names them (BR-COM-022). */
export const consentPersonPaths = { contacts: "CONTACT", leads: "LEAD" } as const;
export type ConsentPersonType = (typeof consentPersonPaths)[keyof typeof consentPersonPaths];
export const consentChannels = ["EMAIL", "WHATSAPP"] as const;
export type ConsentChannel = (typeof consentChannels)[number];
export const consentStatuses = ["SUBSCRIBED", "UNSUBSCRIBED", "UNKNOWN"] as const;
export type ConsentStatus = (typeof consentStatuses)[number];
/** What a change came from. MERGE and CONVERSION carry on what another record of the same person already held. */
export const consentSources = ["MEMBER", "FORM", "IMPORT", "UNSUBSCRIBE_LINK", "KEYWORD", "BOOKING", "MERGE", "CONVERSION"] as const;
export type ConsentSource = (typeof consentSources)[number];
/** `setConsent`: one or more channels at once; `expectedVersion` is 0 for a channel nobody recorded yet. */
export const setConsentInput = z.strictObject({
  changes: z
    .array(
      z.strictObject({
        channel: z.enum(consentChannels, "Choose email or WhatsApp."),
        status: z.enum(consentStatuses, "Choose subscribed, unsubscribed or unknown."),
        expectedVersion: z.number().int().min(0).max(2147483647),
      }),
    )
    .min(1, "Change at least one channel.")
    .max(consentChannels.length, "Name each channel once.")
    .refine((changes) => new Set(changes.map((change) => change.channel)).size === changes.length, "Name each channel once."),
});
export type SetConsentInput = z.infer<typeof setConsentInput>;
