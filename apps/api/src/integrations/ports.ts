import { ProviderTestFailed, type ProviderApp } from "../platform/public.js";
import type { NormalizedNotice } from "./notices.js";

/**
 * Adapter ports (Integrations §11). Provider payloads, IDs and error codes stay behind these (BR-INT-012); every call
 * that reaches a provider goes through the safe HTTP client and runs outside any transaction.
 */

/** Tokens as a provider grants them. Held in memory only while they are sealed or used. */
export interface GrantedCredentials {
  accessToken: string;
  refreshToken?: string;
  /** When the access token stops working, if the provider says. */
  expiresAt?: Date;
  scopes: readonly string[];
}

/** The provider account a grant reaches: a page, an ad account or a mailbox. */
export interface ExternalAccount {
  id: string;
  name: string;
  /** The account's email address; a MAILBOX or CALENDAR provider must give it. */
  address?: string;
}

/** The provider refused the grant: it was revoked or expired at the provider. The connection needs reauthorizing. */
export class GrantRefused extends Error {}
/** The provider could not be reached or answered with a failure that may pass. */
export class ProviderUnavailable extends Error {}
/** The provider's rate limit is reached: nothing is wrong, and the work goes on a little later. */
export class ProviderThrottled extends ProviderUnavailable {}

export interface Authorizer {
  /** Whether the provider supports PKCE (RFC 7636). */
  pkce: boolean;
  authorizationUrl(input: { state: string; codeChallenge?: string; redirectUri: string; scopes: readonly string[] }): URL | Promise<URL>;
  exchange(input: { code: string; codeVerifier?: string; redirectUri: string }): Promise<GrantedCredentials>;
  /** Throws `GrantRefused` when the provider says the grant is no longer valid. */
  refresh?(refreshToken: string): Promise<GrantedCredentials>;
  revoke?(credentials: { accessToken?: string; refreshToken?: string }): Promise<void>;
  account(credentials: GrantedCredentials): Promise<ExternalAccount>;
}

/** Request headers as received, names in lower case. */
export type ReceivedHeaders = Readonly<Record<string, string | string[] | undefined>>;

/** Per-provider intake: one address for every customer's events, signed with the app's secret. */
export interface WebhookVerifier {
  /** The provider's notices have no body: what they say, and their proof, is in the headers. */
  bodiless?: boolean;
  verify(raw: Buffer, headers: ReceivedHeaders, secrets: readonly Buffer[]): boolean | Promise<boolean>;
  /** Answers the provider's subscription check, or null when the request is not one. */
  handshake?(query: Readonly<Record<string, string>>, verifyToken: string): string | null;
  /** For a provider that checks a new address with an empty POST: the text to answer, or null when it is not one. */
  validate?(query: Readonly<Record<string, string>>): string | null;
}

export interface DeliveryParser {
  /** One notice per object the batch reports, each with the account that routes it. */
  notices(raw: Buffer, headers: ReceivedHeaders): NormalizedNotice[];
}

export interface Subscriptions {
  subscribe(accessToken: string, accountId: string): Promise<string | undefined>;
  unsubscribe(accessToken: string, accountId: string): Promise<void>;
}

/**
 * Reads the answer to a refresh token that does not exist, which OAuth token endpoints refuse only after they accepted
 * the client ID and secret. Any answer that does not say so counts as a failed test.
 */
export function judgeCredentials(status: number, reason: string): void {
  if (status === 400 && reason === "invalid_grant") return;
  throw new ProviderTestFailed(reason === "invalid_client" || reason === "unauthorized_client" ? "CREDENTIALS_REFUSED" : "UNEXPECTED_ANSWER");
}

/** What a provider's module supplies besides its descriptor. Each part is optional; the descriptor says which apply. */
export interface ProviderAdapter {
  authorizer?: Authorizer;
  verifier?: WebhookVerifier;
  parser?: DeliveryParser;
  subscriptions?: Subscriptions;
  /** A harmless request that shows whether Folio's own registration is accepted. Throws `ProviderTestFailed`. */
  check?(app: ProviderApp): Promise<void>;
}
