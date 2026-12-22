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
  @ApiProperty({ type: String, nullable: true, enum: ["GRANT_REFUSED", "PROVIDER_UNAVAILABLE", "NO_ADAPTER", "CURSOR_INVALID"] }) lastErrorCode!: string | null;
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
