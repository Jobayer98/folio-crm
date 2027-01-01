import { holidayLimit, targetMinutesLimit, ticketActorKinds, ticketEventTypes, ticketPriorities, ticketStatuses, type TicketActorKind, type TicketEventType, type TicketPriority, type TicketStatus } from "@folio/contracts/tickets";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import type { ClockView } from "./clocks.js";

// Swagger mirrors of docs/openapi/modules/support/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/tickets, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const nullableUuid = { ...uuid, nullable: true } as const;
const instant = { type: String, format: "date-time" } as const;
const nullableInstant = { ...instant, nullable: true } as const;
const nullableText = { type: String, nullable: true } as const;
const number = { type: String, pattern: "^T-[1-9][0-9]*$" } as const;
const subject = { type: String, minLength: 1, maxLength: 200 } as const;
const status = { type: String, enum: ticketStatuses } as const;
const priority = { type: String, enum: ticketPriorities } as const;
const category = { type: String, nullable: true, pattern: "^[A-Z0-9_]{1,40}$" } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const settingsVersion = { ...version, minimum: 0 } as const;

/** A nullable object, declared inline: OpenAPI 3.0 ignores nullable beside a $ref or allOf. */
const nullableObject = (required: string[], properties: Record<string, object>) => ({ type: "object", nullable: true, required, properties, selfRequired: true }) as const;
const id = { type: "string", format: "uuid" };
const name = { type: "string" };
const company = nullableObject(["id", "name", "restricted"], { id, name: { type: "string", nullable: true }, restricted: { type: "boolean" } });
const assignee = nullableObject(["membershipId", "name"], { membershipId: id, name });
const team = nullableObject(["id", "name"], { id, name });
const conversation = nullableObject(["id", "restricted"], { id: { ...id, nullable: true }, restricted: { type: "boolean" } });
const previous = nullableObject(["id", "number"], { id, number: { type: "string", pattern: "^T-[1-9][0-9]*$" } });
const target = nullableObject(["state", "targetMinutes", "usedSeconds", "dueAt", "breachedAt"], {
  state: { type: "string", enum: ["RUNNING", "PAUSED", "STOPPED"] },
  targetMinutes: { type: "integer", minimum: 1 },
  usedSeconds: { type: "integer", minimum: 0 },
  dueAt: { type: "string", format: "date-time", nullable: true },
  breachedAt: { type: "string", format: "date-time", nullable: true },
});

export class TicketRequester {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(nullableText) name!: string | null;
  @ApiProperty({ type: Boolean }) restricted!: boolean;
}
export class Ticket {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(number) number!: string;
  @ApiProperty(subject) subject!: string;
  @ApiProperty(status) status!: TicketStatus;
  @ApiProperty(priority) priority!: TicketPriority;
  @ApiProperty(category) category!: string | null;
  @ApiProperty({ type: TicketRequester }) requester!: TicketRequester;
  @ApiProperty(company) company!: { id: string; name: string | null; restricted: boolean } | null;
  @ApiProperty(assignee) assignee!: { membershipId: string; name: string } | null;
  @ApiProperty(team) team!: { id: string; name: string } | null;
  @ApiProperty(conversation) conversation!: { id: string | null; restricted: boolean } | null;
  @ApiProperty(previous) previousTicket!: { id: string; number: string } | null;
  @ApiProperty(target) firstResponse!: ClockView | null;
  @ApiProperty(target) resolution!: ClockView | null;
  @ApiProperty(nullableInstant) firstRespondedAt!: string | null;
  @ApiProperty(nullableInstant) resolvedAt!: string | null;
  @ApiProperty(nullableInstant) closesAt!: string | null;
  @ApiProperty(nullableInstant) closedAt!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class TicketEvent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ticketEventTypes }) type!: TicketEventType;
  @ApiProperty(nullableText) from!: string | null;
  @ApiProperty(nullableText) to!: string | null;
  @ApiProperty(nullableText) fromName!: string | null;
  @ApiProperty(nullableText) toName!: string | null;
  @ApiProperty({ type: String, enum: ticketActorKinds }) actorKind!: TicketActorKind;
  @ApiProperty(nullableText) actorName!: string | null;
  @ApiProperty(instant) at!: string;
}
export class TicketDetail {
  @ApiProperty({ type: Ticket }) ticket!: Ticket;
  @ApiProperty({ type: [TicketEvent], maxItems: 200 }) events!: TicketEvent[];
}
export class TicketResponse {
  @ApiProperty({ type: Ticket }) data!: Ticket;
}
export class TicketDetailResponse {
  @ApiProperty({ type: TicketDetail }) data!: TicketDetail;
}
export class TicketListResponse {
  @ApiProperty({ type: [Ticket] }) data!: Ticket[];
  @ApiProperty(nullableText) nextCursor!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) total!: number;
}
export class CreateTicketInput {
  @ApiProperty(subject) subject!: string;
  @ApiProperty(uuid) requesterContactId!: string;
  @ApiPropertyOptional(priority) priority?: TicketPriority;
  @ApiPropertyOptional(category) category?: string | null;
  @ApiPropertyOptional(nullableUuid) assigneeMembershipId?: string | null;
  @ApiPropertyOptional(nullableUuid) teamId?: string | null;
}
export class CreateConversationTicketInput {
  @ApiPropertyOptional(subject) subject?: string;
  @ApiPropertyOptional(uuid) requesterContactId?: string;
  @ApiPropertyOptional(priority) priority?: TicketPriority;
  @ApiPropertyOptional(category) category?: string | null;
  @ApiPropertyOptional(nullableUuid) assigneeMembershipId?: string | null;
  @ApiPropertyOptional(nullableUuid) teamId?: string | null;
}
export class UpdateTicketInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(subject) subject?: string;
  @ApiPropertyOptional(status) status?: TicketStatus;
  @ApiPropertyOptional(priority) priority?: TicketPriority;
  @ApiPropertyOptional(category) category?: string | null;
  @ApiPropertyOptional(nullableUuid) assigneeMembershipId?: string | null;
  @ApiPropertyOptional(nullableUuid) teamId?: string | null;
}
export class InboxTicketSettings {
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty(priority) defaultPriority!: TicketPriority;
  @ApiProperty(nullableUuid) teamId!: string | null;
  @ApiProperty({ type: "integer", minimum: 0 }) version!: number;
}
export class InboxTicketSettingsResponse {
  @ApiProperty({ type: InboxTicketSettings }) data!: InboxTicketSettings;
}
export class SaveInboxTicketSettingsInput {
  @ApiProperty(settingsVersion) expectedVersion!: number;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty(priority) defaultPriority!: TicketPriority;
  @ApiProperty(nullableUuid) teamId!: string | null;
}
const nullableMinutes = { type: "integer", minimum: 1, maximum: targetMinutesLimit, nullable: true } as const;
export class SlaTarget {
  @ApiProperty(priority) priority!: TicketPriority;
  @ApiProperty(nullableMinutes) firstResponseMinutes!: number | null;
  @ApiProperty(nullableMinutes) resolutionMinutes!: number | null;
}
export class SlaPolicy {
  @ApiProperty({ type: "integer", minimum: 0 }) version!: number;
  @ApiProperty({ type: [SlaTarget], minItems: 4, maxItems: 4 }) targets!: SlaTarget[];
}
export class BusinessDay {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 7 }) weekday!: number;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 1439 }) startMinute!: number;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 1440 }) endMinute!: number;
}
const holidays = { type: "array", items: { type: "string", format: "date" }, maxItems: holidayLimit } as const;
export class BusinessHours {
  @ApiProperty({ type: "integer", minimum: 0 }) version!: number;
  @ApiProperty({ type: [BusinessDay], maxItems: 7 }) days!: BusinessDay[];
  @ApiProperty(holidays) holidays!: string[];
}
export class SupportSettings {
  @ApiProperty({ type: SlaPolicy }) policy!: SlaPolicy;
  @ApiProperty({ type: BusinessHours }) businessHours!: BusinessHours;
  @ApiProperty({ type: String }) timezone!: string;
}
export class SupportSettingsResponse {
  @ApiProperty({ type: SupportSettings }) data!: SupportSettings;
}
export class SaveSlaPolicyInput {
  @ApiProperty(settingsVersion) expectedVersion!: number;
  @ApiProperty({ type: [SlaTarget], minItems: 4, maxItems: 4 }) targets!: SlaTarget[];
}
export class SaveBusinessHoursInput {
  @ApiProperty(settingsVersion) expectedVersion!: number;
  @ApiProperty({ type: [BusinessDay], minItems: 1, maxItems: 7 }) days!: BusinessDay[];
  @ApiProperty(holidays) holidays!: string[];
}
