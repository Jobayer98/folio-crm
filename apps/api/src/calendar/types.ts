import { meetingOutcomes, meetingStatuses, meetingTargetTypes, reminderMinuteOptions, type MeetingOutcome, type MeetingStatus, type MeetingTargetType } from "@folio/contracts/calendar";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

// Swagger mirrors of docs/openapi/modules/calendar/schemas.yaml for the migration bridge (pnpm api:check).
// Runtime validation uses the Zod schemas in @folio/contracts/calendar, not these classes.
const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
const timeZone = { type: String, maxLength: 64 } as const;
const title = { type: String, minLength: 1, maxLength: 200 } as const;
const location = { type: String, nullable: true, maxLength: 500 } as const;
const notes = { type: String, nullable: true, maxLength: 5000 } as const;
const name = { type: String, maxLength: 200 } as const;
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;
const minutes = { type: "integer", enum: [...reminderMinuteOptions] } as const;
const attendees = { type: "array", items: { type: "string", format: "uuid" }, minItems: 1, maxItems: 20, uniqueItems: true } as const;
const targetType = { type: String, enum: meetingTargetTypes } as const;

export class MeetingTarget {
  @ApiProperty(targetType) type!: MeetingTargetType;
  @ApiProperty(uuid) id!: string;
}
export class MeetingAttendee {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty(name) name!: string;
}
export class Meeting {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(title) title!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(instant) endsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty(location) location!: string | null;
  @ApiProperty(notes) notes!: string | null;
  @ApiProperty({ type: String, enum: meetingStatuses }) status!: MeetingStatus;
  // The library's types only allow a boolean `required`, but the document needs the list of required properties.
  @ApiProperty({
    type: "object",
    nullable: true,
    required: ["type", "id"],
    properties: { type: { type: "string", enum: [...meetingTargetTypes] }, id: { type: "string", format: "uuid" } },
    selfRequired: true,
  } as never)
  target!: { type: MeetingTargetType; id: string } | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 401 }) targetName!: string | null;
  @ApiProperty(uuid) organizerMembershipId!: string;
  @ApiProperty(name) organizerName!: string;
  @ApiProperty({ type: [MeetingAttendee], maxItems: 20 }) attendees!: MeetingAttendee[];
  @ApiProperty({
    type: "object",
    nullable: true,
    required: ["name", "email"],
    properties: { name: { type: "string", nullable: true, maxLength: 401 }, email: { type: "string", nullable: true, maxLength: 254 } },
    selfRequired: true,
  } as never)
  customer!: { name: string | null; email: string | null } | null;
  @ApiProperty(minutes) reminderMinutes!: number;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty(instant) createdAt!: string;
  @ApiProperty(instant) updatedAt!: string;
}
export class MeetingResponse {
  @ApiProperty({ type: Meeting }) data!: Meeting;
}
export class BusyTime {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(instant) endsAt!: string;
}
export class MeetingListResponse {
  @ApiProperty({ type: [Meeting], maxItems: 1000 }) data!: Meeting[];
  @ApiProperty({ type: [BusyTime] }) busy!: BusyTime[];
  @ApiProperty({ type: Boolean }) truncated!: boolean;
}
export class CreateMeetingInput {
  @ApiProperty(title) title!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(instant) endsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
  @ApiPropertyOptional(location) location?: string | null;
  @ApiPropertyOptional(notes) notes?: string | null;
  @ApiPropertyOptional(attendees) attendeeMembershipIds?: string[];
  @ApiPropertyOptional({ type: MeetingTarget }) target?: MeetingTarget;
  @ApiPropertyOptional({ ...minutes, default: 15 }) reminderMinutes?: number;
  @ApiPropertyOptional({ type: Boolean, default: false }) inviteCustomer?: boolean;
}
export class UpdateMeetingInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiPropertyOptional(title) title?: string;
  @ApiPropertyOptional(instant) startsAt?: string;
  @ApiPropertyOptional(instant) endsAt?: string;
  @ApiPropertyOptional(timeZone) timeZone?: string;
  @ApiPropertyOptional(location) location?: string | null;
  @ApiPropertyOptional(notes) notes?: string | null;
  @ApiPropertyOptional(attendees) attendeeMembershipIds?: string[];
  @ApiPropertyOptional(minutes) reminderMinutes?: number;
  @ApiPropertyOptional({ type: Boolean, enum: [true] }) inviteCustomer?: true;
}
export class MeetingOutcomeInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, enum: meetingOutcomes }) outcome!: MeetingOutcome;
}
export class WorkingHours {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 7 }) weekday!: number;
  @ApiProperty({ type: "integer", minimum: 0, maximum: 1439 }) startMinute!: number;
  @ApiProperty({ type: "integer", minimum: 1, maximum: 1440 }) endMinute!: number;
}
export class Availability {
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty({ type: [WorkingHours], maxItems: 28 }) hours!: WorkingHours[];
}
export class AvailabilityResponse {
  @ApiProperty({ type: Availability }) data!: Availability;
}
export class SetAvailabilityInput {
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty({ type: [WorkingHours], maxItems: 28 }) hours!: WorkingHours[];
}
