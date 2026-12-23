import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time", nullable: true } as const;
// A key of the workspace's lead source set (BR-CFG-014).
const leadSourceKey = { type: String, pattern: "^[A-Z0-9_]{1,40}$" } as const;
const ownerSetting = {
  type: String,
  enum: ["MEMBER", "ROUTING"],
  description: "MEMBER: the default owner, or nobody. ROUTING: whoever the workspace's lead routing rules choose.",
} as const;
const statuses = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"];
const version = { type: "integer", minimum: 1, maximum: 2147483647 } as const;

export interface CaptureSourceOwner {
  membershipId: string;
  name: string;
}
export class CaptureSource {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, enum: ["CONNECTION", "FORM"] }) kind!: string;
  @ApiProperty({ ...uuid, nullable: true, description: "Null for a form of Folio's own." }) connectionId!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalFormId!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalFormName!: string | null;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
  @ApiProperty(leadSourceKey) leadSource!: string;
  @ApiProperty(ownerSetting) ownerSetting!: string;
  @ApiProperty({
    type: "object",
    nullable: true,
    description: "Null: with ownerSetting MEMBER, captured leads are unassigned.",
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
  @ApiProperty(leadSourceKey) leadSource!: string;
  @ApiProperty({ ...ownerSetting, required: false }) ownerSetting?: string;
  @ApiProperty({ ...uuid, nullable: true, required: false }) defaultOwnerMembershipId?: string | null;
}
export class UpdateCaptureSourceInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100, required: false }) displayName?: string;
  @ApiProperty({ ...leadSourceKey, required: false }) leadSource?: string;
  @ApiProperty({ ...ownerSetting, required: false }) ownerSetting?: string;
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
  @ApiProperty({ type: String, enum: ["DEFAULT_OWNER", "UNASSIGNED", "UNASSIGNED_INACTIVE_OWNER", "ROUTED"] }) ownerApplied!: string;
  @ApiProperty({ ...uuid, nullable: true, description: "The routing rule that chose the owner; null when the workspace's fallback was used." }) routingRuleId!: string | null;
  @ApiProperty({ type: "integer", minimum: 1, nullable: true }) mappingVersion!: number | null;
  @ApiProperty({ type: "integer", minimum: 1, nullable: true, description: "For a form: the version the visitor saw." }) formVersion!: number | null;
  @ApiProperty({ type: Boolean, nullable: true, description: "The visitor's answer to the form's consent question; null when it asked none." })
  consentGiven!: boolean | null;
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

export class CaptureFormField {
  @ApiProperty({ type: String, description: "firstName, lastName, companyName, email, phone or custom.<key>." }) key!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: String, nullable: true }) help!: string | null;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: Boolean, description: "Never shown to the visitor; always sends value." }) hidden!: boolean;
  @ApiProperty({ type: String, nullable: true, description: "A hidden field's fixed option key." }) value!: string | null;
}
export interface CaptureFormConsent {
  text: string;
  required: boolean;
}
// The property itself is always present; the inner list names the object's own fields.
const consentSchema = {
  type: "object",
  nullable: true,
  selfRequired: true,
  required: ["text", "required"],
  properties: { text: { type: "string", minLength: 1, maxLength: 1000 }, required: { type: "boolean" } },
} satisfies ApiPropertyOptions;
export class CaptureFormCounts {
  @ApiProperty({ type: "integer", minimum: 0 }) created!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) spam!: number;
  @ApiProperty({ type: "integer", minimum: 0 }) otherRejected!: number;
}
export class CaptureForm {
  @ApiProperty({ ...uuid, description: "The form's capture source." }) id!: string;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
  @ApiProperty(leadSourceKey) leadSource!: string;
  @ApiProperty(ownerSetting) ownerSetting!: string;
  @ApiProperty({
    type: "object",
    nullable: true,
    description: "Null: with ownerSetting MEMBER, captured leads are unassigned.",
    selfRequired: true,
    required: ["membershipId", "name"],
    properties: { membershipId: { type: "string", format: "uuid" }, name: { type: "string" } },
  })
  defaultOwner!: CaptureSourceOwner | null;
  @ApiProperty({ type: String, enum: ["ASSIGNEE_INACTIVE", "MAPPING_REJECTS"], nullable: true }) attentionCode!: string | null;
  @ApiProperty({ type: "integer", minimum: 1, description: "The latest saved version, which visitors see." }) formVersion!: number;
  @ApiProperty({ type: String, description: "The hosted page's address; it answers only while the form is active." }) publicUrl!: string;
  @ApiProperty({ type: CaptureFormCounts }) lastSevenDays!: CaptureFormCounts;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
  @ApiProperty(instant) archivedAt!: string | null;
}
export class CaptureFormListResponse {
  @ApiProperty({ type: [CaptureForm] }) data!: CaptureForm[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class CaptureFormDetail extends CaptureForm {
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: [CaptureFormField] }) fields!: CaptureFormField[];
  @ApiProperty(consentSchema) consent!: CaptureFormConsent | null;
  @ApiProperty({ type: String }) successMessage!: string;
  @ApiProperty({ type: String, nullable: true }) redirectUrl!: string | null;
  @ApiProperty({ type: [String], description: "The https sites that may frame the form; none means no site may." }) allowedOrigins!: string[];
  @ApiProperty({ type: String, format: "date-time" }) savedAt!: string;
  @ApiProperty({ type: String, nullable: true }) savedByName!: string | null;
  @ApiProperty({ type: String, description: "HTML that shows the form inside one of the allowed sites." }) embedCode!: string;
}
export class CaptureFormResponse {
  @ApiProperty({ type: CaptureFormDetail }) data!: CaptureFormDetail;
}
export class CreateCaptureFormInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) displayName!: string;
  @ApiProperty(leadSourceKey) leadSource!: string;
  @ApiProperty({ ...ownerSetting, required: false }) ownerSetting?: string;
  @ApiProperty({ ...uuid, nullable: true, required: false }) defaultOwnerMembershipId?: string | null;
}
export class CaptureFormFieldInput {
  @ApiProperty({ type: String, pattern: "^(firstName|lastName|companyName|email|phone|custom\\.[a-z][a-z0-9_]{0,39})$" }) key!: string;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) label!: string;
  @ApiProperty({ type: String, maxLength: 200, nullable: true, required: false }) help?: string | null;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: Boolean, required: false, default: false }) hidden?: boolean;
  @ApiProperty({ type: String, maxLength: 40, nullable: true, required: false }) value?: string | null;
}
export class SaveCaptureFormInput {
  @ApiProperty(version) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) title!: string;
  @ApiProperty({ type: [CaptureFormFieldInput], minItems: 1, maxItems: 30 }) fields!: CaptureFormFieldInput[];
  @ApiProperty(consentSchema) consent!: CaptureFormConsent | null;
  @ApiProperty({ type: String, minLength: 1, maxLength: 500 }) successMessage!: string;
  @ApiProperty({ type: String, maxLength: 2000, nullable: true, required: false }) redirectUrl?: string | null;
  @ApiProperty({ type: [String], maxItems: 10 }) allowedOrigins!: string[];
}

export class PublicFormOption {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) label!: string;
}
export class PublicFormQuestion {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: String, nullable: true }) help!: string | null;
  @ApiProperty({ type: Boolean }) required!: boolean;
  @ApiProperty({ type: String, enum: ["TEXT", "LONG_TEXT", "NUMBER", "MONEY", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT", "URL", "EMAIL", "PHONE"] })
  type!: string;
  @ApiProperty({ type: [PublicFormOption], nullable: true }) options!: PublicFormOption[] | null;
  @ApiProperty({ type: "integer", minimum: 0, nullable: true }) numberScale!: number | null;
}
export class PublicForm {
  @ApiProperty({ type: String }) workspaceName!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: [PublicFormQuestion] }) questions!: PublicFormQuestion[];
  @ApiProperty(consentSchema) consent!: CaptureFormConsent | null;
  @ApiProperty({ type: String, nullable: true, description: "The country a phone number without a code is read in." }) phoneRegion!: string | null;
  @ApiProperty({ type: [String], description: "The sites that may frame the page." }) allowedOrigins!: string[];
  @ApiProperty({ type: "integer", minimum: 1 }) formVersion!: number;
  @ApiProperty({ type: String, description: "Proves when the page was shown; sent back with the answers, once." }) token!: string;
}
export class PublicFormResponse {
  @ApiProperty({ type: PublicForm }) data!: PublicForm;
}
const utmText = { type: String, maxLength: 2000, required: false } as const;
export class FormCampaign {
  @ApiProperty(utmText) utmSource?: string;
  @ApiProperty(utmText) utmMedium?: string;
  @ApiProperty(utmText) utmCampaign?: string;
  @ApiProperty(utmText) utmTerm?: string;
  @ApiProperty(utmText) utmContent?: string;
}
export class SubmitPublicFormInput {
  @ApiProperty({ type: String, maxLength: 400 }) token!: string;
  @ApiProperty({
    type: "object",
    description: "Answers by question key.",
    additionalProperties: { anyOf: [{ type: "string" }, { type: "boolean" }, { type: "array", items: { type: "string" } }] },
  })
  answers!: Record<string, string | boolean | string[]>;
  @ApiProperty({ type: Boolean, required: false, default: false }) consent?: boolean;
  @ApiProperty({ type: FormCampaign, required: false }) utm?: FormCampaign;
  @ApiProperty({ type: String, maxLength: 2000, required: false, default: "", description: "Left empty by people." }) website?: string;
}
export class SubmittedForm {
  @ApiProperty({ type: String }) message!: string;
  @ApiProperty({ type: String, nullable: true, description: "Where to send the visitor instead of showing the message." }) redirectUrl!: string | null;
}
export class SubmittedFormResponse {
  @ApiProperty({ type: SubmittedForm }) data!: SubmittedForm;
}
