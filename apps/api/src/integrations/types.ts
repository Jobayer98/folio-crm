import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time", nullable: true } as const;
const statuses = ["ACTIVE", "ERROR", "NEEDS_REAUTH", "SUSPENDED", "REVOKED"];

export class IntegrationProvider {
  @ApiProperty({ type: String, pattern: "^[a-z]+(-[a-z]+)*$", maxLength: 50 }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: ["LEAD_SOURCE", "MAILBOX", "CALENDAR", "MESSAGING"] }) category!: string;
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
  /** PERSONAL: a member's own mailbox, made by `createdBy` (BR-INT-018). */
  @ApiProperty({ type: String, enum: ["WORKSPACE", "PERSONAL"] }) scope!: "WORKSPACE" | "PERSONAL";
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
const count = { type: "integer", minimum: 0 } as const;
/** The ledger's counts for one connection over the last 24 hours. */
export class DeliveryCounts {
  @ApiProperty({ ...count, description: "Every delivery received, whatever became of it." }) received!: number;
  @ApiProperty(count) processed!: number;
  @ApiProperty(count) rejected!: number;
  @ApiProperty(count) failed!: number;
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
  @ApiProperty({ type: DeliveryCounts }) last24Hours!: DeliveryCounts;
}
export class IntegrationConnectionResponse {
  @ApiProperty({ type: IntegrationConnectionDetail }) data!: IntegrationConnectionDetail;
}

export class CreateWebhookInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) displayName!: string;
}
export class UpdateConnectionInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) displayName!: string;
}
export class RotateSecretInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
}
export class WebhookCreated {
  @ApiProperty({ type: IntegrationConnectionDetail }) connection!: IntegrationConnectionDetail;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Shown once. Null when the same Idempotency-Key is sent again: the secret is never stored readable.",
  })
  signingSecret!: string | null;
}
export class WebhookCreatedResponse {
  @ApiProperty({ type: WebhookCreated }) data!: WebhookCreated;
}
export class RotatedSecret {
  @ApiProperty({ type: String, description: "Shown once." }) signingSecret!: string;
  @ApiProperty({ type: String, format: "date-time", description: "Until then the previous secret is accepted too." })
  previousValidUntil!: string;
}
export class RotatedSecretResponse {
  @ApiProperty({ type: RotatedSecret }) data!: RotatedSecret;
}

export class StartOAuthInput {
  @ApiProperty({ type: String, maxLength: 50, pattern: "^[a-z]+(-[a-z]+)*$" }) provider!: string;
}
export class ConnectionVersionInput {
  @ApiProperty({ type: "integer", minimum: 1, maximum: 2147483647 }) expectedVersion!: number;
}
export class OAuthStart {
  @ApiProperty({ type: String, format: "uri", description: "Send the whole page here. Valid until expiresAt, once." })
  authorizationUrl!: string;
  @ApiProperty({ type: String, format: "date-time" }) expiresAt!: string;
}
export class OAuthStartResponse {
  @ApiProperty({ type: OAuthStart }) data!: OAuthStart;
}

const deliveryStatuses = ["RECEIVED", "PROCESSED", "REJECTED", "FAILED"];
/** A delivery as the connection page lists it: never its payload. */
export class IntegrationDelivery {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String, format: "date-time" }) receivedAt!: string;
  @ApiProperty({ type: String, enum: deliveryStatuses }) status!: string;
  @ApiProperty({ type: String, nullable: true }) errorCode!: string | null;
  @ApiProperty({ ...count, description: "Times it was processed." }) attempts!: number;
}
export class IntegrationDeliveryListResponse {
  @ApiProperty({ type: [IntegrationDelivery] }) data!: IntegrationDelivery[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class IntegrationDeliveryResponse {
  @ApiProperty({ type: IntegrationDelivery }) data!: IntegrationDelivery;
}

const keyStatuses = ["ACTIVE", "EXPIRED", "REVOKED"];
export class ApiKey {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, pattern: "^[A-Za-z0-9]{8}$", description: "The public part of the key, after fk_." }) prefix!: string;
  @ApiProperty({ type: String, isArray: true, description: "The permissions the key may use." }) ceiling!: string[];
  @ApiProperty({ type: String, enum: ["NONE", "WORKSPACE"], description: "WORKSPACE keys may read every record; NONE keys only create." })
  visibility!: "NONE" | "WORKSPACE";
  @ApiProperty({ type: String, enum: keyStatuses }) status!: "ACTIVE" | "EXPIRED" | "REVOKED";
  @ApiProperty({ type: IntegrationCreator }) createdBy!: IntegrationCreator;
  @ApiProperty({ type: String, format: "date-time" }) createdAt!: string;
  @ApiProperty({ type: String, format: "date-time" }) expiresAt!: string;
  @ApiProperty({ ...instant, description: "At most a minute behind." }) lastUsedAt!: string | null;
  @ApiProperty(instant) revokedAt!: string | null;
}
export class ApiKeyListResponse {
  @ApiProperty({ type: [ApiKey] }) data!: ApiKey[];
  @ApiProperty({ type: String, nullable: true }) nextCursor!: string | null;
}
export class ApiKeyResponse {
  @ApiProperty({ type: ApiKey }) data!: ApiKey;
}
export class CreateApiKeyInput {
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 }) name!: string;
  @ApiProperty({ type: String, isArray: true, minItems: 1, maxItems: 20, uniqueItems: true }) ceiling!: string[];
  @ApiProperty({ type: String, enum: ["NONE", "WORKSPACE"] }) visibility!: string;
  @ApiProperty({ type: "integer", minimum: 1, description: "30, 90, 180 or 365." }) expiresInDays!: number;
}
export class ApiKeyCreated {
  @ApiProperty({ type: ApiKey }) key!: ApiKey;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The whole key, shown once. Null when the same Idempotency-Key is sent again: the secret is never stored readable.",
  })
  secret!: string | null;
}
export class ApiKeyCreatedResponse {
  @ApiProperty({ type: ApiKeyCreated }) data!: ApiKeyCreated;
}
