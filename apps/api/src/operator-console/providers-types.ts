import { operatorConnectionStatuses, operatorProviderCategories, operatorProviderStatuses, type OperatorProviderStatus } from "@folio/contracts/operator-console";
import { ApiProperty, type ApiPropertyOptions } from "@nestjs/swagger";
import { OperatorBusinessPerson } from "./businesses-types.js";

const uuid = { type: String, format: "uuid" } as const;
const dateTime = { type: String, format: "date-time" } as const;
const count = { type: "integer", minimum: 0 } as const;
const text = { type: String, nullable: true } as const;
const reason = { type: String, minLength: 10, maxLength: 500 } as const;
const secret = { type: String, minLength: 8, maxLength: 512, writeOnly: true } as const;
const total = { type: "integer", minimum: 0, maximum: 10000 } as const;
const orNull = (required: string[], properties: Record<string, unknown>) => ({ type: "object", nullable: true, selfRequired: true, required, properties }) as ApiPropertyOptions;
const number = { type: "integer", minimum: 0 };
const instant = { type: "string", format: "date-time" };

export interface OperatorProviderConnectionHealth {
  active: number;
  failing: number;
  needsReauth: number;
}
export interface OperatorProviderWebhookHealth {
  received: number;
  failed: number;
  lastReceivedAt: string | null;
}
const connections = orNull(["active", "failing", "needsReauth"], { active: number, failing: number, needsReauth: number });
/** Of the last seven days. */
const webhooks = orNull(["received", "failed", "lastReceivedAt"], { received: number, failed: number, lastReceivedAt: { ...instant, nullable: true } });

export class OperatorProvider {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, enum: [...operatorProviderCategories] }) category!: (typeof operatorProviderCategories)[number];
  @ApiProperty({ type: String, enum: [...operatorProviderStatuses] }) status!: OperatorProviderStatus;
  /** Null for a provider customers do not connect to. */
  @ApiProperty(connections) connections!: OperatorProviderConnectionHealth | null;
  /** Null for a provider that sends no webhooks. */
  @ApiProperty(webhooks) webhooks!: OperatorProviderWebhookHealth | null;
  @ApiProperty({ ...count, nullable: true }) connectedBusinesses!: number | null;
  @ApiProperty({ ...dateTime, nullable: true }) lastSuccessAt!: string | null;
}
export class OperatorProviderListResponse {
  @ApiProperty({ type: [OperatorProvider] }) data!: OperatorProvider[];
}

export interface OperatorProviderSecretFacts {
  lastFour: string | null;
  replacedAt: string | null;
}
export interface OperatorProviderWebhook {
  url: string;
  events: string[];
  signingSecret: { lastFour: string | null } | null;
}
export class OperatorProviderDetail extends OperatorProvider {
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty({ type: Boolean }) switchable!: boolean;
  @ApiProperty({ type: String, enum: ["APP", "SECRET", "NONE"] }) editable!: "APP" | "SECRET" | "NONE";
  @ApiProperty({ type: Boolean }) testable!: boolean;
  /** Where the credentials in use come from. */
  @ApiProperty({ type: String, nullable: true, enum: ["CONSOLE", "SERVER"] }) source!: "CONSOLE" | "SERVER" | null;
  @ApiProperty(text) clientId!: string | null;
  /** Never more than the last four characters, and none of a short secret. */
  @ApiProperty(orNull(["lastFour", "replacedAt"], { lastFour: { type: "string", nullable: true, maxLength: 4 }, replacedAt: { ...instant, nullable: true } })) secret!: OperatorProviderSecretFacts | null;
  @ApiProperty({ ...dateTime, nullable: true }) testedAt!: string | null;
  /** Null when the last test passed. */
  @ApiProperty(text) testCode!: string | null;
  /** The same in plain words. */
  @ApiProperty(text) testMessage!: string | null;
  @ApiProperty({ type: [String] }) scopes!: string[];
  @ApiProperty(text) callbackUrl!: string | null;
  @ApiProperty(
    orNull(["url", "events", "signingSecret"], {
      url: { type: "string" },
      events: { type: "array", items: { type: "string" } },
      signingSecret: { type: "object", nullable: true, required: ["lastFour"], properties: { lastFour: { type: "string", nullable: true, maxLength: 4 } } },
    }),
  )
  webhook!: OperatorProviderWebhook | null;
  @ApiProperty(count) version!: number;
}
export class OperatorProviderResponse {
  @ApiProperty({ type: OperatorProviderDetail }) data!: OperatorProviderDetail;
}

export class OperatorProviderTest {
  @ApiProperty({ type: Boolean }) ok!: boolean;
  @ApiProperty(text) code!: string | null;
  @ApiProperty(text) message!: string | null;
  @ApiProperty(count) durationMs!: number;
  @ApiProperty(dateTime) testedAt!: string;
}
export class OperatorProviderTestResponse {
  @ApiProperty({ type: OperatorProviderTest }) data!: OperatorProviderTest;
}

export class OperatorProviderConnection {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: OperatorBusinessPerson }) business!: OperatorBusinessPerson;
  @ApiProperty({ type: String, enum: ["WORKSPACE", "PERSONAL"] }) scope!: "WORKSPACE" | "PERSONAL";
  @ApiProperty({ type: String, enum: [...operatorConnectionStatuses] }) status!: (typeof operatorConnectionStatuses)[number];
  @ApiProperty(dateTime) connectedAt!: string;
  @ApiProperty({ ...dateTime, nullable: true }) lastSuccessAt!: string | null;
  @ApiProperty({ ...dateTime, nullable: true }) lastErrorAt!: string | null;
  @ApiProperty(text) lastErrorCode!: string | null;
}
export class OperatorProviderConnectionListResponse {
  @ApiProperty({ type: [OperatorProviderConnection] }) data!: OperatorProviderConnection[];
  @ApiProperty(total) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

/** What staff did with the provider, and the latest failure of each customer's connection. */
export class OperatorProviderLogEntry {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(dateTime) occurredAt!: string;
  @ApiProperty({ type: String }) event!: string;
  @ApiProperty({ type: String, enum: ["SUCCESS", "FAILURE", "DENIED"] }) result!: "SUCCESS" | "FAILURE" | "DENIED";
  @ApiProperty(text) errorCode!: string | null;
  @ApiProperty(text) operatorName!: string | null;
  @ApiProperty(text) businessName!: string | null;
  @ApiProperty(text) reason!: string | null;
}
export class OperatorProviderLogListResponse {
  @ApiProperty({ type: [OperatorProviderLogEntry] }) data!: OperatorProviderLogEntry[];
  @ApiProperty(total) total!: number;
  @ApiProperty({ type: Boolean }) more!: boolean;
}

const version = { type: "integer", minimum: 0 } as const;
export class OperatorProviderConfigurationInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: String, minLength: 1, maxLength: 255 }) clientId!: string;
  @ApiProperty(secret) clientSecret!: string;
  @ApiProperty(reason) reason!: string;
}
export class OperatorProviderSecretInput {
  @ApiProperty(version) version!: number;
  @ApiProperty(secret) secret!: string;
  @ApiProperty(reason) reason!: string;
}
export class OperatorProviderSwitchInput {
  @ApiProperty(version) version!: number;
  @ApiProperty({ type: Boolean }) enabled!: boolean;
  @ApiProperty(reason) reason!: string;
}
