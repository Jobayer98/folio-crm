import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const kinds = ["PERSONAL", "SHARED"];
const accountStatuses = ["ACTIVE", "PAUSED", "DISCONNECTED"];
const strategies = ["UNASSIGNED", "ROUND_ROBIN"];

export class MailboxProvider {
  @ApiProperty({ type: String, maxLength: 50 }) code!: string;
  @ApiProperty({ type: String, maxLength: 100 }) name!: string;
}
export class MailboxProviderListResponse {
  @ApiProperty({ type: [MailboxProvider] }) data!: MailboxProvider[];
}

/** A nullable object, declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const nullableObject = (required: string[], properties: Record<string, object>) =>
  ({ type: "object", nullable: true, required, properties, selfRequired: true }) as const;
const accountOwner = nullableObject(["membershipId", "name"], { membershipId: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 200 } });
const inboxTeam = nullableObject(["id", "name"], { id: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 60 } });
/** The Integrations connection behind a mailbox: whether Folio can still reach it. */
export class ChannelAccountConnection {
  @ApiProperty({ type: String, enum: ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"] }) status!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 50 }) lastErrorCode!: string | null;
}
/** Where the mailbox's own sync stands (BR-COM-014). */
export class ChannelAccountSync {
  @ApiProperty({ type: String, format: "date-time", nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ["GRANT_REFUSED", "PROVIDER_UNAVAILABLE", "PROVIDER_DISABLED", "NO_ADAPTER", "CURSOR_INVALID"] }) lastErrorCode!: string | null;
  @ApiProperty({ type: "integer", nullable: true, minimum: 0, maximum: 2147483647, description: "Seconds behind: since the last success, when the latest run failed." })
  lagSeconds!: number | null;
}
export class ChannelAccountView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: "PERSONAL" | "SHARED";
  @ApiProperty({ type: String, enum: ["EMAIL"] }) channelType!: "EMAIL";
  @ApiProperty({ type: String, maxLength: 254 }) address!: string;
  @ApiProperty({ type: String, maxLength: 100 }) displayName!: string;
  @ApiProperty({ type: String, enum: accountStatuses }) status!: "ACTIVE" | "PAUSED" | "DISCONNECTED";
  @ApiProperty(accountOwner) owner!: { membershipId: string; name: string } | null;
  @ApiProperty({ type: String, maxLength: 50 }) provider!: string;
  @ApiProperty({ type: String, maxLength: 100 }) providerName!: string;
  @ApiProperty({ type: ChannelAccountConnection }) connection!: ChannelAccountConnection;
  @ApiProperty({ type: ChannelAccountSync }) sync!: ChannelAccountSync;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) inboxId!: string | null;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty(version) version!: number;
}
export class ChannelAccountResponse {
  @ApiProperty({ type: ChannelAccountView }) data!: ChannelAccountView;
}
export class ChannelAccountListResponse {
  @ApiProperty({ type: [ChannelAccountView] }) data!: ChannelAccountView[];
}

export class StartMailboxConnectionInput {
  @ApiProperty({ type: String, maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" }) provider!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: string;
}
export class MailboxConnectionStart {
  @ApiProperty({ type: String, format: "uri", description: "Send the whole page here. Valid until expiresAt, once." })
  authorizationUrl!: string;
  @ApiProperty({ type: String, format: "date-time" }) expiresAt!: string;
}
export class MailboxConnectionStartResponse {
  @ApiProperty({ type: MailboxConnectionStart }) data!: MailboxConnectionStart;
}
export class ChannelVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}

export class InboxMember {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
}
export class InboxChannel {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: "PERSONAL" | "SHARED";
  @ApiProperty({ type: String, maxLength: 254 }) address!: string;
  @ApiProperty({ type: String, maxLength: 100 }) displayName!: string;
  @ApiProperty({ type: String, enum: accountStatuses }) status!: "ACTIVE" | "PAUSED" | "DISCONNECTED";
}
export class InboxView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 60 }) name!: string;
  @ApiProperty(inboxTeam) team!: { id: string; name: string } | null;
  @ApiProperty({ type: String, enum: strategies }) assignmentStrategy!: "UNASSIGNED" | "ROUND_ROBIN";
  @ApiProperty({ type: [InboxMember] }) members!: InboxMember[];
  @ApiProperty({ type: [InboxChannel] }) channels!: InboxChannel[];
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty(version) version!: number;
}
export class InboxResponse {
  @ApiProperty({ type: InboxView }) data!: InboxView;
}
export class InboxListResponse {
  @ApiProperty({ type: [InboxView] }) data!: InboxView[];
}
export class CreateInboxInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) name!: string;
  @ApiProperty({ type: String, format: "uuid", nullable: true, required: false }) teamId?: string | null;
  @ApiProperty({ type: String, enum: strategies, required: false }) assignmentStrategy?: string;
}
export class UpdateInboxInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60, required: false }) name?: string;
  @ApiProperty({ type: String, format: "uuid", nullable: true, required: false }) teamId?: string | null;
  @ApiProperty({ type: String, enum: strategies, required: false }) assignmentStrategy?: string;
}
export class SetInboxMembersInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: "array", items: { type: "string", format: "uuid" }, maxItems: 1000 }) membershipIds!: string[];
}
export class SetInboxChannelsInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: "array", items: { type: "string", format: "uuid" }, maxItems: 100 }) channelAccountIds!: string[];
}

const recordTypes = ["CONTACT", "LEAD", "COMPANY"];
export class LinkConversationInput {
  @ApiProperty({ type: String, enum: recordTypes }) recordType!: string;
  @ApiProperty(uuid) recordId!: string;
}
export class ConversationLinkView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: recordTypes }) recordType!: "CONTACT" | "LEAD" | "COMPANY";
  @ApiProperty(uuid) recordId!: string;
  @ApiProperty({ type: String, enum: ["AUTO", "MANUAL"] }) origin!: "AUTO" | "MANUAL";
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
}
export class ConversationLinkResponse {
  @ApiProperty({ type: ConversationLinkView }) data!: ConversationLinkView;
}

const statuses = ["OPEN", "PENDING", "CLOSED"];
const memberRef = nullableObject(["membershipId", "name"], { membershipId: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 200 } });
const party = nullableObject(["address", "name"], { address: { type: "string", maxLength: 254 }, name: { type: "string", nullable: true, maxLength: 200 } });
const inboxRef = nullableObject(["id", "name"], { id: { type: "string", format: "uuid" }, name: { type: "string", maxLength: 60 } });
type Member = { membershipId: string; name: string } | null;
type Party = { address: string; name: string | null } | null;

/** The mailbox a conversation came through. */
export class ConversationAccountRef {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 254 }) address!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: "PERSONAL" | "SHARED";
}
/** A linked record the reader can see, by name. */
export class ConversationRecordRef {
  @ApiProperty({ type: String, enum: recordTypes }) recordType!: "CONTACT" | "LEAD" | "COMPANY";
  @ApiProperty(uuid) recordId!: string;
  @ApiProperty({ type: String, maxLength: 500 }) name!: string;
}
/** A conversation as a list shows it (BR-COM-006): only conversations in the reader's scope are listed. */
export class ConversationListItem {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 500 }) subject!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: "OPEN" | "PENDING" | "CLOSED";
  @ApiProperty({ type: Boolean, description: "False while it is in the unmatched list." }) matched!: boolean;
  @ApiProperty({ type: String, format: "date-time" }) lastMessageAt!: string;
  @ApiProperty({ type: String, maxLength: 200, description: "The start of the latest email's text; never a note." }) preview!: string;
  @ApiProperty({ ...party, description: "Who the conversation is with: the latest sender, or the first recipient of mail sent from Folio's side." })
  correspondent!: Party;
  @ApiProperty(inboxRef) inbox!: { id: string; name: string } | null;
  @ApiProperty({ type: ConversationAccountRef }) account!: ConversationAccountRef;
  @ApiProperty(memberRef) assignee!: Member;
  @ApiProperty({ type: [ConversationRecordRef], description: "Linked records the reader can see." }) links!: ConversationRecordRef[];
}
export class ConversationListResponse {
  @ApiProperty({ type: [ConversationListItem] }) data!: ConversationListItem[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
/** How many open or pending conversations each view of the inbox holds, inside the reader's scope. */
export class ConversationCounts {
  @ApiProperty({ type: "integer", minimum: 0 }) mine!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) unassigned!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) unmatched!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) open!: number;
}
export class ConversationCountsResponse {
  @ApiProperty({ type: ConversationCounts }) data!: ConversationCounts;
}
export const emailAttachmentStatuses = ["WAITING", "CHECKING", "READY", "BLOCKED", "REFUSED", "TOO_LARGE", "NO_ROOM", "FAILED", "UNAVAILABLE", "DELETED"] as const;
/** A file of an email (BR-COM-015). Its content is offered only once it is checked: `fileId` then names it for downloadFile. */
export class EmailAttachment {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) name!: string;
  @ApiProperty({ type: "integer", minimum: 0, description: "Bytes, as far as they are known." }) size!: number;
  @ApiProperty({
    type: String,
    enum: emailAttachmentStatuses,
    description:
      "WAITING: still to be fetched from the mailbox; CHECKING: waiting for the malware check; READY: can be downloaded; BLOCKED: malware was found; REFUSED: a type Folio does not keep; TOO_LARGE: past the size limit; NO_ROOM: the workspace's storage is full; FAILED: it could not be fetched or checked; UNAVAILABLE: this server takes no files; DELETED: removed from Folio.",
  })
  status!: (typeof emailAttachmentStatuses)[number];
  @ApiProperty({ ...uuid, nullable: true, description: "For downloadFile, only while READY." }) fileId!: string | null;
  @ApiProperty({ type: Boolean, description: "Whether the reader may ask to fetch it again." }) canRetry!: boolean;
  @ApiProperty({ type: Boolean, description: "Whether the reader may delete it." }) canDelete!: boolean;
}
export class EmailAttachmentResponse {
  @ApiProperty({ type: EmailAttachment }) data!: EmailAttachment;
}
export class CopyFileToAttachmentInput {
  @ApiProperty(uuid) fileId!: string;
}
/** A message or an internal note. A note has an author and no sender, and is never sent (BR-COM-009). */
export class ConversationMessage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["INBOUND", "OUTBOUND"] }) direction!: "INBOUND" | "OUTBOUND";
  @ApiProperty({ type: String, enum: ["EXTERNAL", "INTERNAL"] }) visibility!: "EXTERNAL" | "INTERNAL";
  @ApiProperty(party) from!: Party;
  @ApiProperty(memberRef) author!: Member;
  @ApiProperty({ type: "array", items: { type: "string", maxLength: 254 }, maxItems: 500 }) to!: string[];
  @ApiProperty({ type: "array", items: { type: "string", maxLength: 254 }, maxItems: 500 }) cc!: string[];
  @ApiProperty({ type: String, maxLength: 500 }) subject!: string;
  @ApiProperty({ type: String, description: "Plain text." }) text!: string;
  @ApiProperty({ type: Boolean, description: "The text was cut at the stored limit." }) truncated!: boolean;
  @ApiProperty({ type: Boolean, description: "getMessageBody shows this email's own layout." }) hasHtml!: boolean;
  @ApiProperty({ type: Boolean, description: "The layout has remote images, hidden until the reader asks for them (BR-COM-012)." }) remoteImages!: boolean;
  @ApiProperty({ type: String, format: "date-time" }) sentAt!: string;
  @ApiProperty({ type: String, nullable: true, enum: ["QUEUED", "SENDING", "SENT", "DELIVERED", "FAILED"] }) status!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 60, description: "Why the latest attempt to send it failed." }) failureCode!: string | null;
  @ApiProperty({ type: Boolean, description: "Whether the reader may send a failed message again." }) canRetry!: boolean;
  @ApiProperty({ type: [EmailAttachment], maxItems: 50, description: "The email's files, in its order." }) attachments!: EmailAttachment[];
}
export class ConversationMessageResponse {
  @ApiProperty({ type: ConversationMessage }) data!: ConversationMessage;
}
export class ConversationMessagePage {
  @ApiProperty({ type: [ConversationMessage], description: "Oldest first." }) data!: ConversationMessage[];
  @ApiProperty({ type: String, nullable: true, description: "Pass as `before` for the messages before these." }) before!: string | null;
}
export class ConversationParticipant {
  @ApiProperty({ type: String, maxLength: 254 }) address!: string;
  @ApiProperty({ type: String, nullable: true, maxLength: 200 }) name!: string | null;
  @ApiProperty({ type: String, enum: ["FROM", "TO", "CC"] }) role!: "FROM" | "TO" | "CC";
}
/** A link of the conversation; `name` is null for a record the reader cannot see. */
export class ConversationLinkDetail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: recordTypes }) recordType!: "CONTACT" | "LEAD" | "COMPANY";
  @ApiProperty(uuid) recordId!: string;
  @ApiProperty({ type: String, enum: ["AUTO", "MANUAL"] }) origin!: "AUTO" | "MANUAL";
  @ApiProperty({ type: String, nullable: true, maxLength: 500 }) name!: string | null;
}
export class ConversationSuggestion {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 500 }) name!: string;
}
export class ConversationPersonSuggestion {
  @ApiProperty({ type: String, enum: ["CONTACT", "LEAD"] }) recordType!: "CONTACT" | "LEAD";
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 500 }) name!: string;
}
export class ConversationMemberRef {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String, maxLength: 200 }) name!: string;
}
/** One change of the assignee; `actor` is null when the inbox's default strategy made it. */
export class ConversationAssignmentEntry {
  @ApiProperty(memberRef) from!: Member;
  @ApiProperty(memberRef) to!: Member;
  @ApiProperty(memberRef) actor!: Member;
  @ApiProperty({ type: String, format: "date-time" }) at!: string;
}
/** One conversation with its latest messages and notes, oldest first. */
export class ConversationDetail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 500 }) subject!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: "OPEN" | "PENDING" | "CLOSED";
  @ApiProperty({ type: Boolean }) matched!: boolean;
  @ApiProperty({ type: String, format: "date-time" }) lastMessageAt!: string;
  @ApiProperty(inboxRef) inbox!: { id: string; name: string } | null;
  @ApiProperty({ type: ConversationAccountRef }) account!: ConversationAccountRef;
  @ApiProperty(memberRef) assignee!: Member;
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: Boolean, description: "Whether the reader may assign it and change its status (BR-COM-007)." }) canWork!: boolean;
  @ApiProperty({ type: [ConversationParticipant] }) participants!: ConversationParticipant[];
  @ApiProperty({ type: [ConversationLinkDetail] }) links!: ConversationLinkDetail[];
  @ApiProperty({ type: [ConversationSuggestion], description: "Companies whose domain is a participant's, not yet linked (BR-COM-005)." })
  suggestedCompanies!: ConversationSuggestion[];
  @ApiProperty({ type: [ConversationPersonSuggestion], description: "Contacts and leads with a participant's email address, not yet linked (BR-COM-005)." })
  suggestedPeople!: ConversationPersonSuggestion[];
  @ApiProperty({ type: [ConversationMemberRef], description: "Who may be assigned; empty unless canWork." }) assignees!: ConversationMemberRef[];
  @ApiProperty({ type: [ConversationAssignmentEntry], description: "The latest 20 changes, newest first." }) history!: ConversationAssignmentEntry[];
  @ApiProperty({ type: [ConversationMessage], description: "The latest 50, oldest first." }) messages!: ConversationMessage[];
  @ApiProperty({ type: String, nullable: true, description: "Pass as `before` to list earlier messages." }) messagesBefore!: string | null;
}
export class ConversationResponse {
  @ApiProperty({ type: ConversationDetail }) data!: ConversationDetail;
}
export class AssignConversationInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, format: "uuid", nullable: true }) assigneeMembershipId!: string | null;
}
export class SetConversationStatusInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
}
export class AddConversationNoteInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 10000 }) body!: string;
}
export class ConversationLead {
  @ApiProperty(uuid) leadId!: string;
  @ApiProperty({ type: ConversationLinkView }) link!: ConversationLinkView;
}
export class ConversationLeadResponse {
  @ApiProperty({ type: ConversationLead }) data!: ConversationLead;
}

/** A mailbox the caller may send from (BR-COM-008): their own, or a shared one of an inbox they belong to. */
export class SendingAccount {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: kinds }) kind!: "PERSONAL" | "SHARED";
  @ApiProperty({ type: String, maxLength: 254 }) address!: string;
  @ApiProperty({ type: String, maxLength: 100 }) displayName!: string;
  @ApiProperty({ type: "integer", minimum: 0, description: "Bytes of files one email may carry in all; 0 when it can carry none." }) maxAttachmentBytes!: number;
}
export class SendingAccountListResponse {
  @ApiProperty({ type: [SendingAccount] }) data!: SendingAccount[];
}
const addresses = { type: "array", items: { type: "string", format: "email", maxLength: 254 }, maxItems: 50 } as const;
const attached = { type: "array", items: { type: "string", format: "uuid" }, maxItems: 20, uniqueItems: true, required: false } as const;
export class SendReplyInput {
  @ApiProperty(uuid) fromAccountId!: string;
  @ApiProperty({ ...addresses, minItems: 1 }) to!: string[];
  @ApiProperty({ ...addresses, required: false }) cc?: string[];
  @ApiProperty({ type: String, minLength: 1, maxLength: 50000 }) body!: string;
  @ApiProperty({ type: String, maxLength: 200, required: false }) subject?: string;
  @ApiProperty(attached) attachmentIds?: string[];
}
export class SendNewEmailInput {
  @ApiProperty(uuid) fromAccountId!: string;
  @ApiProperty({ ...addresses, minItems: 1 }) to!: string[];
  @ApiProperty({ ...addresses, required: false }) cc?: string[];
  @ApiProperty({ type: String, minLength: 1, maxLength: 50000 }) body!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 200 }) subject!: string;
  @ApiProperty({ type: String, enum: ["CONTACT", "LEAD", "COMPANY"], required: false }) recordType?: string;
  @ApiProperty({ ...uuid, required: false }) recordId?: string;
  @ApiProperty(attached) attachmentIds?: string[];
}
/** An email accepted for sending, and the conversation it is in. */
export class QueuedEmail {
  @ApiProperty(uuid) conversationId!: string;
  @ApiProperty({ type: ConversationMessage }) message!: ConversationMessage;
}
export class QueuedEmailResponse {
  @ApiProperty({ type: QueuedEmail }) data!: QueuedEmail;
}
const visibilities = ["PERSONAL", "SHARED"];
/** A saved email text (BR-COM-010); `canEdit` says whether the reader may change or delete it. */
export class MessageTemplate {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 60 }) name!: string;
  @ApiProperty({ type: String, maxLength: 200 }) subject!: string;
  @ApiProperty({ type: String, maxLength: 20000 }) body!: string;
  @ApiProperty({ type: String, enum: visibilities }) visibility!: "PERSONAL" | "SHARED";
  @ApiProperty({ type: ConversationMemberRef }) owner!: ConversationMemberRef;
  @ApiProperty({ type: Boolean }) canEdit!: boolean;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty(version) version!: number;
}
export class MessageTemplateResponse {
  @ApiProperty({ type: MessageTemplate }) data!: MessageTemplate;
}
export class MessageTemplateListResponse {
  @ApiProperty({ type: [MessageTemplate] }) data!: MessageTemplate[];
}
export class CreateTemplateInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 60 }) name!: string;
  @ApiProperty({ type: String, maxLength: 200, required: false }) subject?: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 20000 }) body!: string;
  @ApiProperty({ type: String, enum: visibilities }) visibility!: string;
}
export class UpdateTemplateInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 60, required: false }) name?: string;
  @ApiProperty({ type: String, maxLength: 200, required: false }) subject?: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 20000, required: false }) body?: string;
  @ApiProperty({ type: String, enum: visibilities, required: false }) visibility?: string;
}
export class RenderTemplateInput {
  @ApiProperty({ ...uuid, required: false }) contactId?: string;
  @ApiProperty({ ...uuid, required: false }) leadId?: string;
  @ApiProperty({ ...uuid, required: false }) companyId?: string;
}
/** A template with its fields filled in; `missing` names the fields that came out empty. */
export class RenderedTemplate {
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty({ type: String }) body!: string;
  @ApiProperty({ type: "array", items: { type: "string", maxLength: 100 } }) missing!: string[];
}
export class RenderedTemplateResponse {
  @ApiProperty({ type: RenderedTemplate }) data!: RenderedTemplate;
}

const consentChannelNames = ["EMAIL", "WHATSAPP"];
const consentStates = ["SUBSCRIBED", "UNSUBSCRIBED", "UNKNOWN"];
const consentOrigins = ["MEMBER", "FORM", "IMPORT", "UNSUBSCRIBE_LINK", "KEYWORD", "BOOKING", "MERGE", "CONVERSION"];
const consentVersion = { type: "integer", minimum: 0, maximum: 2147483647 } as const;
/** Whether a person agreed to messages on one channel (BR-COM-022). */
export class ChannelConsent {
  @ApiProperty({ type: String, enum: consentChannelNames }) channel!: "EMAIL" | "WHATSAPP";
  @ApiProperty({ type: String, enum: consentStates }) status!: "SUBSCRIBED" | "UNSUBSCRIBED" | "UNKNOWN";
  @ApiProperty({ type: String, nullable: true, enum: consentOrigins }) source!: string | null;
  @ApiProperty(accountOwner) changedBy!: { membershipId: string; name: string } | null;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) changedAt!: string | null;
  @ApiProperty(consentVersion) version!: number;
}
/** One change, kept for good. */
export class ConsentEvent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: consentChannelNames }) channel!: "EMAIL" | "WHATSAPP";
  @ApiProperty({ type: String, enum: consentStates }) status!: "SUBSCRIBED" | "UNSUBSCRIBED" | "UNKNOWN";
  @ApiProperty({ type: String, enum: consentOrigins }) source!: string;
  @ApiProperty(accountOwner) changedBy!: { membershipId: string; name: string } | null;
  @ApiProperty({ type: String, format: "date-time" }) changedAt!: string;
}
export class PersonConsent {
  @ApiProperty({ type: [ChannelConsent] }) channels!: ChannelConsent[];
  @ApiProperty({ type: [ConsentEvent], maxItems: 50 }) history!: ConsentEvent[];
  @ApiProperty({ type: Boolean }) hasOlder!: boolean;
  @ApiProperty({ type: Boolean }) canChange!: boolean;
}
export class PersonConsentResponse {
  @ApiProperty({ type: PersonConsent }) data!: PersonConsent;
}
export class ConsentChange {
  @ApiProperty({ type: String, enum: consentChannelNames }) channel!: string;
  @ApiProperty({ type: String, enum: consentStates }) status!: string;
  @ApiProperty(consentVersion) expectedVersion!: number;
}
export class SetConsentInput {
  @ApiProperty({ type: [ConsentChange], minItems: 1, maxItems: 2 }) changes!: ConsentChange[];
}
