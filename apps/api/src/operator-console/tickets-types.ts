import { operatorTicketPriorities, operatorTicketStatuses, type OperatorTicketPriority, type OperatorTicketStatus } from "@folio/contracts/operator-console";
import { supportCategories, type SupportCategory } from "@folio/contracts/support";
import { ApiProperty, ApiPropertyOptional, type ApiPropertyOptions } from "@nestjs/swagger";
import { OperatorFeatureHistoryEntry } from "./features-types.js";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const number = { type: String, pattern: "^FS-[0-9]+$" } as const;
const text = { type: String, minLength: 1, maxLength: 2000 } as const;
const category = { type: String, enum: [...supportCategories] } as const;
const status = { type: String, enum: [...operatorTicketStatuses] } as const;
const priority = { type: String, enum: [...operatorTicketPriorities] } as const;
/** Declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const assignee = {
  type: "object",
  nullable: true,
  required: ["id", "name"],
  selfRequired: true,
  properties: { id: { type: "string", format: "uuid" }, name: { type: "string" } },
} as unknown as ApiPropertyOptions;

export class OperatorTicketPerson {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorTicketSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty(category) category!: SupportCategory;
  @ApiProperty(status) status!: OperatorTicketStatus;
  @ApiProperty(priority) priority!: OperatorTicketPriority;
  @ApiProperty({ type: OperatorTicketPerson }) business!: OperatorTicketPerson;
  @ApiProperty({ type: String }) requesterName!: string;
  @ApiProperty(assignee) assignee!: OperatorTicketPerson | null;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorTicketListResponse {
  @ApiProperty({ type: [OperatorTicketSummary] }) data!: OperatorTicketSummary[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorTicketOverview {
  /** Waiting for Folio. */
  @ApiProperty(count) open!: number;
  /** Waiting for the customer. */
  @ApiProperty(count) pending!: number;
  /** Not solved, and nobody has it. */
  @ApiProperty(count) unassigned!: number;
  @ApiProperty(count) urgent!: number;
  /** Who can have a ticket. */
  @ApiProperty({ type: [OperatorTicketPerson] }) assignees!: OperatorTicketPerson[];
}
export class OperatorTicketOverviewResponse {
  @ApiProperty({ type: OperatorTicketOverview }) data!: OperatorTicketOverview;
}
export class OperatorTicketMessage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["CUSTOMER", "SUPPORT", "NOTE"] }) kind!: "CUSTOMER" | "SUPPORT" | "NOTE";
  @ApiProperty({ type: String }) authorName!: string;
  @ApiProperty(text) text!: string;
  @ApiProperty(dateTime) createdAt!: string;
}
export class OperatorTicketRequester {
  /** The person's user ID. */
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) email!: string;
  @ApiProperty({ type: String, enum: ["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"] }) role!: "OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM";
  /** Someone who left the business gets no email. */
  @ApiProperty({ type: Boolean }) active!: boolean;
}
export class OperatorTicketBusiness extends OperatorTicketPerson {
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "ERASING"] }) status!: "ACTIVE" | "SUSPENDED" | "ERASING";
  @ApiProperty({ type: String, nullable: true }) planName!: string | null;
  @ApiProperty({ type: String, nullable: true, enum: ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "PAUSED", "LOCKED"] }) subscriptionState!: "TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED" | null;
}
export class OperatorTicketLink {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty(status) status!: OperatorTicketStatus;
}
export class OperatorTicketDetail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty(category) category!: SupportCategory;
  @ApiProperty(status) status!: OperatorTicketStatus;
  @ApiProperty(priority) priority!: OperatorTicketPriority;
  @ApiProperty({ type: OperatorTicketBusiness }) business!: OperatorTicketBusiness;
  @ApiProperty({ type: OperatorTicketRequester }) requester!: OperatorTicketRequester;
  @ApiProperty(assignee) assignee!: OperatorTicketPerson | null;
  @ApiProperty({ type: [OperatorTicketMessage] }) messages!: OperatorTicketMessage[];
  /** The business's other tickets, the latest first. */
  @ApiProperty({ type: [OperatorTicketLink] }) others!: OperatorTicketLink[];
  @ApiProperty({ type: [OperatorFeatureHistoryEntry] }) history!: OperatorFeatureHistoryEntry[];
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class OperatorTicketResponse {
  @ApiProperty({ type: OperatorTicketDetail }) data!: OperatorTicketDetail;
}
export class OperatorTicketMessageInput {
  @ApiProperty(text) message!: string;
}
export class OperatorTicketUpdateInput {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiPropertyOptional(status) status?: OperatorTicketStatus;
  @ApiPropertyOptional(priority) priority?: OperatorTicketPriority;
  @ApiPropertyOptional({ ...uuid, nullable: true }) assigneeId?: string | null;
}

export class SupportRequestSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty(category) category!: SupportCategory;
  @ApiProperty({ type: String, enum: ["WAITING", "ANSWERED", "SOLVED"] }) state!: "WAITING" | "ANSWERED" | "SOLVED";
  @ApiProperty({ type: String }) requesterName!: string;
  @ApiProperty(dateTime) lastMessageAt!: string;
  @ApiProperty({ type: String }) lastMessageBy!: string;
  /** Who wrote last: the reader, somebody else of the workspace, or Folio. */
  @ApiProperty({ type: String, enum: ["YOU", "MEMBER", "SUPPORT"] }) lastMessageFrom!: "YOU" | "MEMBER" | "SUPPORT";
  @ApiProperty(dateTime) createdAt!: string;
}
export class SupportRequestListResponse {
  @ApiProperty({ type: [SupportRequestSummary] }) data!: SupportRequestSummary[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class SupportRequestMessage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["YOU", "MEMBER", "SUPPORT"] }) from!: "YOU" | "MEMBER" | "SUPPORT";
  @ApiProperty({ type: String }) authorName!: string;
  @ApiProperty(text) text!: string;
  @ApiProperty(dateTime) createdAt!: string;
}
export class SupportRequest extends SupportRequestSummary {
  @ApiProperty({ type: [SupportRequestMessage] }) messages!: SupportRequestMessage[];
}
export class SupportRequestResponse {
  @ApiProperty({ type: SupportRequest }) data!: SupportRequest;
}
export class CreateSupportRequestInput {
  @ApiProperty(category) category!: SupportCategory;
  @ApiProperty({ type: String, minLength: 1, maxLength: 120 }) subject!: string;
  @ApiProperty(text) message!: string;
}
export class ReplyToSupportRequestInput {
  @ApiProperty(text) message!: string;
}
