import { operatorAnnouncementAudiences, operatorAnnouncementPriorities, operatorAnnouncementStatuses, operatorAnnouncementTimings, type OperatorAnnouncementAudience, type OperatorAnnouncementPriority, type OperatorAnnouncementStatus } from "@folio/contracts/operator-console";
import { ApiProperty } from "@nestjs/swagger";
import { OperatorFeatureHistoryEntry } from "./features-types.js";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const time = { type: String, format: "date-time", nullable: true } as const;
const count = { type: "integer", minimum: 0 } as const;
const version = { type: "integer", minimum: 1 } as const;
const title = { type: String, minLength: 1, maxLength: 70 } as const;
const message = { type: String, minLength: 1, maxLength: 240 } as const;
const priority = { type: String, enum: [...operatorAnnouncementPriorities] } as const;
const audience = { type: String, enum: [...operatorAnnouncementAudiences] } as const;
const audienceIds = { type: String, isArray: true, maxItems: 200 } as const;

export class OperatorAnnouncement {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(title) title!: string;
  @ApiProperty(message) message!: string;
  @ApiProperty(priority) priority!: OperatorAnnouncementPriority;
  @ApiProperty(audience) audience!: OperatorAnnouncementAudience;
  /** How many businesses or plans were chosen. */
  @ApiProperty(count) chosen!: number;
  @ApiProperty({ type: String, enum: [...operatorAnnouncementStatuses] }) status!: OperatorAnnouncementStatus;
  /** Published, and its end has passed. */
  @ApiProperty({ type: Boolean }) ended!: boolean;
  @ApiProperty(time) startsAt!: string | null;
  @ApiProperty(time) endsAt!: string | null;
  @ApiProperty(version) version!: number;
}
export class OperatorAnnouncementTarget {
  /** The ID of a business or the code of a plan. */
  @ApiProperty({ type: String }) id!: string;
  /** Null for one that is gone. */
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}
export class OperatorAnnouncementDetail extends OperatorAnnouncement {
  @ApiProperty({ type: [OperatorAnnouncementTarget] }) targets!: OperatorAnnouncementTarget[];
  @ApiProperty(count) reach!: number;
  @ApiProperty({ type: String }) createdBy!: string;
  @ApiProperty(dateTime) createdAt!: string;
  @ApiProperty(dateTime) updatedAt!: string;
  @ApiProperty({ type: [OperatorFeatureHistoryEntry] }) history!: OperatorFeatureHistoryEntry[];
}
export class OperatorAnnouncementResponse {
  @ApiProperty({ type: OperatorAnnouncementDetail }) data!: OperatorAnnouncementDetail;
}
export class OperatorAnnouncementListResponse {
  @ApiProperty({ type: [OperatorAnnouncement] }) data!: OperatorAnnouncement[];
  @ApiProperty({ type: "integer", minimum: 0, maximum: 10000 }) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}
export class OperatorAnnouncementPlan {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class OperatorAnnouncementPlanListResponse {
  @ApiProperty({ type: [OperatorAnnouncementPlan] }) data!: OperatorAnnouncementPlan[];
}
export class OperatorAnnouncementReach {
  /** Active businesses whose members would see it now. */
  @ApiProperty(count) businesses!: number;
}
export class OperatorAnnouncementReachResponse {
  @ApiProperty({ type: OperatorAnnouncementReach }) data!: OperatorAnnouncementReach;
}
export class OperatorAnnouncementInput {
  @ApiProperty(title) title!: string;
  @ApiProperty(message) message!: string;
  @ApiProperty(priority) priority!: OperatorAnnouncementPriority;
  @ApiProperty(audience) audience!: OperatorAnnouncementAudience;
  @ApiProperty(audienceIds) audienceIds!: string[];
  @ApiProperty(time) startsAt!: string | null;
  @ApiProperty(time) endsAt!: string | null;
}
export class OperatorAnnouncementUpdateInput extends OperatorAnnouncementInput {
  @ApiProperty(version) version!: number;
}
export class OperatorAnnouncementReachInput {
  @ApiProperty(audience) audience!: OperatorAnnouncementAudience;
  @ApiProperty(audienceIds) audienceIds!: string[];
}
export class OperatorAnnouncementPublishInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: String, enum: [...operatorAnnouncementTimings] }) timing!: (typeof operatorAnnouncementTimings)[number];
}
export class OperatorAnnouncementArchiveInput {
  @ApiProperty(version) version!: number;
}

export class Announcement {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) title!: string;
  /** Plain text. */
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty(priority) priority!: OperatorAnnouncementPriority;
  @ApiProperty({ type: Boolean }) dismissible!: boolean;
}
export class AnnouncementListResponse {
  @ApiProperty({ type: [Announcement] }) data!: Announcement[];
}
