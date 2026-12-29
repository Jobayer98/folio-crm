import { operatorEmailCategories, operatorEmailLimits as limits } from "@folio/contracts/operator-console";
import { ApiProperty, type ApiPropertyOptions, getSchemaPath } from "@nestjs/swagger";

const dateTime = { type: String, format: "date-time" } as const;
const subject = { type: String, maxLength: limits.subject } as const;
const body = { type: String, maxLength: limits.body } as const;
const version = { type: "integer", minimum: 0 } as const;

export class OperatorEmail {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: [...operatorEmailCategories] }) category!: (typeof operatorEmailCategories)[number];
  @ApiProperty({ type: String }) description!: string;
  /** Of the text that is sent now. */
  @ApiProperty({ type: String }) subject!: string;
  /** 0 while the text in the code is sent. */
  @ApiProperty(version) publishedNumber!: number;
  @ApiProperty({ ...dateTime, nullable: true }) publishedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) publishedBy!: string | null;
  @ApiProperty({ type: Boolean }) hasDraft!: boolean;
  /** False when the published text no longer fits the email, so that the text in the code is sent. */
  @ApiProperty({ type: Boolean }) usable!: boolean;
}
export class OperatorEmailListResponse {
  @ApiProperty({ type: [OperatorEmail] }) data!: OperatorEmail[];
}

export class OperatorEmailIssue {
  @ApiProperty({ type: String, enum: ["subject", "body"] }) field!: "subject" | "body";
  @ApiProperty({ type: String }) message!: string;
}
export class OperatorEmailVariable {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) about!: string;
  @ApiProperty({ type: String }) sample!: string;
  @ApiProperty({ type: Boolean }) required!: boolean;
}
export class OperatorEmailContents {
  @ApiProperty(subject) subject!: string;
  @ApiProperty(body) body!: string;
}
export class OperatorEmailSent extends OperatorEmailContents {
  @ApiProperty(version) number!: number;
}
export interface OperatorEmailDraftText extends OperatorEmailContents {
  savedAt: string;
  savedBy: string | null;
  issues: OperatorEmailIssue[];
}
const draft = {
  type: "object", nullable: true, selfRequired: true, required: ["subject", "body", "savedAt", "savedBy", "issues"],
  properties: {
    subject: { type: "string", maxLength: limits.subject }, body: { type: "string", maxLength: limits.body }, savedAt: { type: "string", format: "date-time" }, savedBy: { type: "string", nullable: true },
    issues: { type: "array", items: { $ref: getSchemaPath(OperatorEmailIssue) } },
  },
} as ApiPropertyOptions;
export class OperatorEmailVersion extends OperatorEmailContents {
  @ApiProperty({ type: "integer", minimum: 1 }) number!: number;
  @ApiProperty({ type: String }) note!: string;
  @ApiProperty(dateTime) publishedAt!: string;
  @ApiProperty({ type: String, nullable: true }) publishedBy!: string | null;
}
export class OperatorEmailDetail {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: [...operatorEmailCategories] }) category!: (typeof operatorEmailCategories)[number];
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: [OperatorEmailVariable] }) variables!: OperatorEmailVariable[];
  @ApiProperty({ type: OperatorEmailSent }) sent!: OperatorEmailSent;
  /** What is wrong with the latest published text; then `sent` is the text in the code. */
  @ApiProperty({ type: [OperatorEmailIssue] }) issues!: OperatorEmailIssue[];
  @ApiProperty(draft) draft!: OperatorEmailDraftText | null;
  /** The text in the code. */
  @ApiProperty({ type: OperatorEmailContents }) standard!: OperatorEmailContents;
  /** Newest first, at most 50. */
  @ApiProperty({ type: [OperatorEmailVersion] }) versions!: OperatorEmailVersion[];
}
export class OperatorEmailResponse {
  @ApiProperty({ type: OperatorEmailDetail }) data!: OperatorEmailDetail;
}

export class OperatorEmailBlock {
  @ApiProperty({ type: String }) text!: string;
  @ApiProperty({ type: Boolean }) link!: boolean;
}
export class OperatorEmailPreviewResult {
  @ApiProperty({ type: String }) subject!: string;
  @ApiProperty({ type: [OperatorEmailBlock] }) blocks!: OperatorEmailBlock[];
  @ApiProperty({ type: [OperatorEmailIssue] }) issues!: OperatorEmailIssue[];
}
export class OperatorEmailPreviewResponse {
  @ApiProperty({ type: OperatorEmailPreviewResult }) data!: OperatorEmailPreviewResult;
}
export class OperatorEmailTest {
  @ApiProperty({ type: String }) to!: string;
}
export class OperatorEmailTestResponse {
  @ApiProperty({ type: OperatorEmailTest }) data!: OperatorEmailTest;
}

export class OperatorEmailPreviewInput extends OperatorEmailContents {}
export class OperatorEmailDraftInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ ...subject, minLength: 1 }) subject!: string;
  @ApiProperty({ ...body, minLength: 1 }) body!: string;
}
export class OperatorEmailSeenInput {
  @ApiProperty(version) version!: number;
}
export class OperatorEmailPublishInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: limits.note }) note!: string;
}
export class OperatorEmailRestoreInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(version) number!: number;
}
