import { bookingQuestionKeys, type BookingQuestionKey } from "@folio/contracts/booking";
import { calendarHealths, meetingOutcomes, meetingStatuses, meetingTargetTypes, reminderMinuteOptions, type CalendarHealth, type MeetingOutcome, type MeetingStatus, type MeetingTargetType } from "@folio/contracts/calendar";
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

const providerCode = { type: String, maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" } as const;
export class CalendarConnection {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(providerCode) provider!: string;
  @ApiProperty({ type: String, maxLength: 100 }) providerName!: string;
  @ApiProperty({ type: String, maxLength: 254, description: "The account, by its email address." }) address!: string;
  @ApiProperty({ type: String, enum: calendarHealths, description: "`DELAYED`: the last sync failed and Folio goes on trying. `SUSPENDED`: nothing syncs while the workspace is suspended." })
  health!: CalendarHealth;
  @ApiProperty({ ...instant, nullable: true }) lastSyncedAt!: string | null;
  @ApiProperty({ type: String, nullable: true, maxLength: 50, pattern: "^[A-Z][A-Z_]*$", description: "Why the last sync stopped, or `EVENT_REFUSED` when the provider did not accept one of the meetings." })
  lastErrorCode!: string | null;
  @ApiProperty(version) version!: number;
}
export class CalendarProvider {
  @ApiProperty(providerCode) code!: string;
  @ApiProperty({ type: String, maxLength: 100 }) name!: string;
}
export class CalendarConnectionListResponse {
  @ApiProperty({ type: [CalendarConnection] }) data!: CalendarConnection[];
  @ApiProperty({ type: [CalendarProvider], description: "The calendar providers this server offers; empty when none is set up." }) providers!: CalendarProvider[];
}
export class StartCalendarConnectionInput {
  @ApiProperty(providerCode) provider!: string;
}
export class CalendarVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}
export class CalendarConnectionStart {
  @ApiProperty({ type: String, format: "uri", description: "Send the whole page here. Valid until expiresAt, once." }) authorizationUrl!: string;
  @ApiProperty(instant) expiresAt!: string;
}
export class CalendarConnectionStartResponse {
  @ApiProperty({ type: CalendarConnectionStart }) data!: CalendarConnectionStart;
}

const slug = { type: String, maxLength: 60, pattern: "^[a-z0-9]+(-[a-z0-9]+)*$" } as const;
const typeName = { type: String, minLength: 1, maxLength: 100 } as const;
const duration = { type: "integer", minimum: 15, maximum: 240 } as const;
const buffer = { type: "integer", minimum: 0, maximum: 60 } as const;
const notice = { type: "integer", minimum: 0, maximum: 336 } as const;
const horizon = { type: "integer", minimum: 1, maximum: 90 } as const;
export class BookingQuestion {
  @ApiProperty({ type: String, enum: bookingQuestionKeys }) key!: BookingQuestionKey;
  @ApiProperty({ type: Boolean }) required!: boolean;
}
export class BookingType {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(typeName) name!: string;
  @ApiProperty(duration) durationMinutes!: number;
  @ApiProperty(buffer) bufferBeforeMinutes!: number;
  @ApiProperty(buffer) bufferAfterMinutes!: number;
  @ApiProperty(notice) noticeHours!: number;
  @ApiProperty(horizon) horizonDays!: number;
  @ApiProperty(location) location!: string | null;
  @ApiProperty({ type: [BookingQuestion], maxItems: 3 }) questions!: BookingQuestion[];
}
export class BookingTeam {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(name) name!: string;
}
export class BookingPage {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ ...uuid, nullable: true }) teamId!: string | null;
  @ApiProperty(name) ownerName!: string;
  @ApiProperty(slug) slug!: string;
  @ApiProperty({ type: String, format: "uri" }) url!: string;
  @ApiProperty({ type: Boolean }) active!: boolean;
  @ApiProperty({ type: Boolean }) hasHours!: boolean;
  @ApiProperty({ type: [BookingType], minItems: 1, maxItems: 10 }) meetingTypes!: BookingType[];
  @ApiProperty(version) version!: number;
  @ApiProperty(instant) updatedAt!: string;
}
export class BookingPageResponse {
  @ApiProperty({ type: BookingPage }) data!: BookingPage;
}
export class BookingPageListResponse {
  @ApiProperty({ type: [BookingPage] }) data!: BookingPage[];
  @ApiProperty({ type: [BookingTeam] }) teams!: BookingTeam[];
}
export class BookingTypeInput {
  @ApiPropertyOptional(uuid) id?: string;
  @ApiProperty(typeName) name!: string;
  @ApiProperty(duration) durationMinutes!: number;
  @ApiPropertyOptional({ ...buffer, default: 0 }) bufferBeforeMinutes?: number;
  @ApiPropertyOptional({ ...buffer, default: 0 }) bufferAfterMinutes?: number;
  @ApiPropertyOptional({ ...notice, default: 0 }) noticeHours?: number;
  @ApiProperty(horizon) horizonDays!: number;
  @ApiPropertyOptional(location) location?: string | null;
  @ApiPropertyOptional({ type: [BookingQuestion], maxItems: 3, default: [] }) questions?: BookingQuestion[];
}
export class SaveBookingPageInput {
  @ApiPropertyOptional(uuid) teamId?: string;
  @ApiProperty({ ...slug, minLength: 1 }) slug!: string;
  @ApiProperty({ type: Boolean }) active!: boolean;
  @ApiProperty({ type: [BookingTypeInput], minItems: 1, maxItems: 10 }) meetingTypes!: BookingTypeInput[];
  @ApiPropertyOptional(version) expectedVersion?: number;
}
export class PublicBookingType {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, maxLength: 100 }) name!: string;
  @ApiProperty(duration) durationMinutes!: number;
  @ApiProperty(horizon) horizonDays!: number;
  @ApiProperty({ type: [BookingQuestion], maxItems: 3 }) questions!: BookingQuestion[];
}
export class PublicBookingPage {
  @ApiProperty(name) workspaceName!: string;
  @ApiProperty({ ...name, nullable: true }) hostName!: string | null;
  @ApiProperty({ type: Boolean }) open!: boolean;
  @ApiProperty({ type: [PublicBookingType], maxItems: 10 }) meetingTypes!: PublicBookingType[];
  @ApiProperty({ type: String, nullable: true, minLength: 2, maxLength: 2 }) phoneRegion!: string | null;
  @ApiProperty({ type: String, maxLength: 400 }) token!: string;
}
export class PublicBookingPageResponse {
  @ApiProperty({ type: PublicBookingPage }) data!: PublicBookingPage;
}
export class SlotList {
  @ApiProperty(instant) from!: string;
  @ApiProperty(instant) to!: string;
  @ApiProperty({ type: "array", items: { type: "string", format: "date-time" } }) slots!: string[];
}
export class SlotListResponse {
  @ApiProperty({ type: SlotList }) data!: SlotList;
}
export class BookingAnswers {
  @ApiPropertyOptional(name) companyName?: string;
  @ApiPropertyOptional({ type: String, maxLength: 32 }) phone?: string;
  @ApiPropertyOptional({ type: String, maxLength: 2000 }) topic?: string;
}
const visitorName = { type: String, minLength: 1, maxLength: 200 } as const;
export class BookSlotInput {
  @ApiProperty({ type: String, maxLength: 400 }) token!: string;
  @ApiProperty(uuid) typeId!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty(visitorName) firstName!: string;
  @ApiProperty(visitorName) lastName!: string;
  @ApiProperty({ type: String, maxLength: 254, format: "email" }) email!: string;
  @ApiPropertyOptional({ type: BookingAnswers }) answers?: BookingAnswers;
  @ApiPropertyOptional({ type: String, maxLength: 2000, default: "" }) website?: string;
}
export class BookedSlot {
  @ApiProperty(name) title!: string;
  @ApiProperty(name) hostName!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(instant) endsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty(location) location!: string | null;
  @ApiProperty({ type: String, maxLength: 254 }) email!: string;
}
export class BookedSlotResponse {
  @ApiProperty({ type: BookedSlot }) data!: BookedSlot;
}
export class Booking {
  @ApiProperty(name) workspaceName!: string;
  @ApiProperty(name) title!: string;
  @ApiProperty(name) hostName!: string;
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(instant) endsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
  @ApiProperty(location) location!: string | null;
  @ApiProperty({ type: Boolean }) canReschedule!: boolean;
  @ApiProperty({ type: Boolean }) canCancel!: boolean;
}
export class BookingResponse {
  @ApiProperty({ type: Booking }) data!: Booking;
}
export class RescheduleBookingInput {
  @ApiProperty(instant) startsAt!: string;
  @ApiProperty(timeZone) timeZone!: string;
}
