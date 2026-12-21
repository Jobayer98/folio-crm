import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time", nullable: true } as const;
const leadSources = ["WEBSITE", "REFERRAL", "PHONE", "EMAIL", "WALK_IN", "EVENT", "SOCIAL_MEDIA", "ADVERTISING", "PARTNER", "OTHER"];
const statuses = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"];
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;

export interface CaptureSourceOwner {
  membershipId: string;
  name: string;
}
export class CaptureSource {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) connectionId!: string;
  @ApiProperty({ type: String, nullable: true }) externalFormId!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalFormName!: string | null;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
  @ApiProperty({ type: String, enum: leadSources }) leadSource!: string;
  @ApiProperty({
    type: "object",
    nullable: true,
    description: "Null: captured leads are unassigned.",
    // The inner list names the object's own fields; the property itself is still always present.
    selfRequired: true,
    required: ["membershipId", "name"],
    properties: { membershipId: { type: "string", format: "uuid" }, name: { type: "string" } },
  })
  defaultOwner!: CaptureSourceOwner | null;
  @ApiProperty({ type: "integer", minimum: 1, nullable: true }) currentMappingVersion!: number | null;
  @ApiProperty({ type: String, enum: ["ASSIGNEE_INACTIVE", "MAPPING_REJECTS"], nullable: true }) attentionCode!: string | null;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty(instant) archivedAt!: string | null;
}
export class CaptureSourceListResponse {
  @ApiProperty({ type: [CaptureSource] }) data!: CaptureSource[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export interface CaptureMapping {
  version: number;
  rules: unknown[];
  createdAt: string;
}
export class CaptureSourceDetail extends CaptureSource {
  @ApiProperty({
    type: "object",
    nullable: true,
    selfRequired: true,
    required: ["version", "rules", "createdAt"],
    properties: {
      version: { type: "integer", minimum: 1 },
      rules: { type: "array", description: "The rules in the grammar of Acquisition §11.", items: { type: "object", additionalProperties: true } },
      createdAt: { type: "string", format: "date-time" },
    },
  })
  mapping!: CaptureMapping | null;
  @ApiProperty({ type: Boolean, description: "Whether the mapping yields a last name and an email or phone (BR-ACQ-004)." })
  mappingComplete!: boolean;
}
export class CaptureSourceResponse {
  @ApiProperty({ type: CaptureSourceDetail }) data!: CaptureSourceDetail;
}

export class CreateCaptureSourceInput {
  @ApiProperty(uuid) connectionId!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) displayName!: string;
  @ApiProperty({ type: String, enum: leadSources }) leadSource!: string;
  @ApiProperty({ ...uuid, nullable: true, required: false }) defaultOwnerMembershipId?: string | null;
}
export class UpdateCaptureSourceInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100, required: false }) displayName?: string;
  @ApiProperty({ type: String, enum: leadSources, required: false }) leadSource?: string;
  @ApiProperty({ ...uuid, nullable: true, required: false }) defaultOwnerMembershipId?: string | null;
}
export class CaptureSourceVersionInput {
  @ApiProperty(version) expectedVersion!: number;
}
export class SaveCaptureMappingInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: "array", items: { type: "object", additionalProperties: true }, minItems: 1, maxItems: 50 }) rules!: unknown[];
}
export class SavedMapping {
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class SavedMappingResponse {
  @ApiProperty({ type: SavedMapping }) data!: SavedMapping;
}
export class TestCaptureMappingInput {
  @ApiProperty({ type: "array", items: { type: "object", additionalProperties: true }, minItems: 1, maxItems: 50 }) rules!: unknown[];
  @ApiProperty({ type: "object", additionalProperties: true, description: "A sample JSON body, at most 64 KiB. Never stored." })
  sample!: Record<string, unknown>;
}
export class MappingIssue {
  @ApiProperty({ type: String }) target!: string;
  @ApiProperty({ type: String }) code!: string;
}
export class MappingTestResult {
  @ApiProperty({ type: "object", additionalProperties: true, description: "What Leads would receive, by Folio field." })
  fields!: Record<string, unknown>;
  @ApiProperty({ type: [MappingIssue] }) errors!: MappingIssue[];
  @ApiProperty({ type: [MappingIssue] }) warnings!: MappingIssue[];
}
export class MappingTestResponse {
  @ApiProperty({ type: MappingTestResult }) data!: MappingTestResult;
}

const attribution = {
  type: "object",
  additionalProperties: { type: "string", maxLength: 500 },
  description: "Campaign and referral details kept with the submission (Acquisition §F).",
} as const;

export class LeadSubmission {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, format: "date-time" }) receivedAt!: string;
  @ApiProperty(instant) submittedAt!: string | null;
  @ApiProperty({ type: String, enum: ["CREATED", "REJECTED"] }) outcome!: string;
  @ApiProperty({ ...uuid, nullable: true }) leadId!: string | null;
  @ApiProperty({ type: String, nullable: true, description: "The lead's name; null when rejected or not visible to the caller." })
  leadName!: string | null;
  @ApiProperty({ type: String, nullable: true }) rejectionCode!: string | null;
  @ApiProperty({ type: String, nullable: true }) rejectionField!: string | null;
  @ApiProperty({ type: String, enum: ["DEFAULT_OWNER", "UNASSIGNED", "UNASSIGNED_INACTIVE_OWNER"] }) ownerApplied!: string;
  @ApiProperty({ type: "integer", minimum: 1, nullable: true }) mappingVersion!: number | null;
  @ApiProperty(attribution) attribution!: Record<string, string>;
  @ApiProperty({ type: Boolean }) isTest!: boolean;
  @ApiProperty({ type: "integer", minimum: 0, description: "Possible duplicates the caller can see." }) duplicateCount!: number;
}
export class LeadSubmissionListResponse {
  @ApiProperty({ type: [LeadSubmission] }) data!: LeadSubmission[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}

export class CapturedRecord {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class LeadCaptureHistoryItem {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) sourceName!: string;
  @ApiProperty({ type: String }) providerName!: string;
  @ApiProperty({ type: String, format: "date-time" }) receivedAt!: string;
  @ApiProperty(instant) submittedAt!: string | null;
  @ApiProperty(attribution) attribution!: Record<string, string>;
  @ApiProperty({ type: Boolean }) isTest!: boolean;
  @ApiProperty({ type: [CapturedRecord], description: "Possible duplicate leads the caller can see." }) duplicateLeads!: CapturedRecord[];
  @ApiProperty({ type: [CapturedRecord], description: "Possible duplicate contacts the caller can see." }) duplicateContacts!: CapturedRecord[];
}
export class LeadCaptureHistoryResponse {
  @ApiProperty({ type: [LeadCaptureHistoryItem] }) data!: LeadCaptureHistoryItem[];
}
