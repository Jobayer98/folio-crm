import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time", nullable: true } as const;
const statuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"];

export class IntegrationProvider {
  @ApiProperty({ type: String, pattern: "^[a-z]+(-[a-z]+)*$", maxLength: 50 }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["LEAD_SOURCE", "MAILBOX", "MESSAGING"] }) category!: string;
  @ApiProperty({ type: String, enum: ["OAUTH2", "SHARED_SECRET"] }) authKind!: string;
  @ApiProperty({ type: String, isArray: true, enum: ["discovery", "subscriptions", "fetch", "backfill"] }) capabilities!: string[];
  @ApiProperty({ type: "integer", minimum: 0, description: "The workspace's connections to this provider that are not revoked." })
  connectionCount!: number;
  @ApiProperty({ type: "integer", minimum: 0, description: "Of those, the ones in ERROR or NEEDS_REAUTH." })
  attentionCount!: number;
}
export class IntegrationProviderListResponse {
  @ApiProperty({ type: [IntegrationProvider] }) data!: IntegrationProvider[];
}

export class IntegrationCreator {
  @ApiProperty(uuid) membershipId!: string;
  @ApiProperty({ type: String }) name!: string;
}
export class IntegrationConnection {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) provider!: string;
  @ApiProperty({ type: String }) providerName!: string;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String, enum: statuses }) status!: string;
  @ApiProperty({ type: String, nullable: true }) statusReason!: string | null;
  @ApiProperty({ type: String, nullable: true }) externalAccountName!: string | null;
  @ApiProperty(instant) lastSuccessAt!: string | null;
  @ApiProperty(instant) lastErrorAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) lastErrorCode!: string | null;
  @ApiProperty({ type: IntegrationCreator }) createdBy!: IntegrationCreator;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: "integer", minimum: 1 }) version!: number;
}
export class IntegrationConnectionListResponse {
  @ApiProperty({ type: [IntegrationConnection] }) data!: IntegrationConnection[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class IntegrationConnectionDetail extends IntegrationConnection {
  @ApiProperty({ type: String, enum: ["OAUTH2", "SHARED_SECRET"] }) authKind!: string;
  @ApiProperty({ type: String, nullable: true }) externalAccountId!: string | null;
  @ApiProperty({ type: [String] }) grantedScopes!: string[];
  @ApiProperty({ type: [String], description: "The permissions the connection may use, frozen at creation." }) ceiling!: string[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: "For a per-connection intake, the path deliveries are posted to on this server, such as /hooks/c/{publicId}. Not a secret.",
  })
  intakePath!: string | null;
  @ApiProperty(instant) revokedAt!: string | null;
}
export class IntegrationConnectionResponse {
  @ApiProperty({ type: IntegrationConnectionDetail }) data!: IntegrationConnectionDetail;
}
