# MOD-INT Integrations: specification

Status: Approved 2026-12-20 (D119), amended by D123 (Google Ads lead forms), D125 (Meta Lead Ads) and D127 (TikTok Lead Generation), including BR-INT-002, 005, 007, 009, 010 and the numbers in §12 and §K. `[OPEN]` items are listed in §N.
Purpose: one safe way for a workspace to connect outside providers. It covers which providers exist, how an account is connected and its credentials kept, how deliveries from providers enter Folio, how connection health is shown, and (designed here, built later) API keys.
Depends on: [post-MVP architecture](../../architecture/post-mvp-architecture.md) §7.1, [Platform §12–§19](../platform/specification.md#12-principal-kinds-b1-req-plt-020) (B1 principals, B2 registry, B4 safe HTTP, B5 vault, B6 public guard, B7 inbound ledger), [Tenancy](../tenancy/specification.md) (permissions, delegable list), [lead-capture plan](../../archive/lead-capture-design-review.md) (F1, F2, F9, §3 ports, §5 tables), [communication review](../../archive/communication-design-review.md) §5, decisions D105, D110, D115–D117.
Authoritative for (once accepted): `REQ-INT-*`, `BR-INT-*`, MOD-INT tables, operation IDs, the provider descriptor, the verification-note format and the adapter ports. Not for: what a delivery means (ACQ, COM), which forms or pages are captured (S8a), or the public API's operations (S8b).

## In plain terms

An Owner or Admin opens **Settings → Integrations**, picks a provider and connects it. For an ad platform this sends them to the provider to approve access and back again. For a **custom webhook** Folio creates an address and a signing secret, shown once, for the customer's own systems to post to. Each workspace has its own connections and credentials; Folio's own app registration with each provider is shared and lives in the server's configuration.

Everything a provider sends goes through the public gate and the inbound ledger from S1, so it is checked, stored once and processed in the background. A connection page shows whether it is healthy, what arrived recently and what failed, and lets an Admin retry a failure. Disconnecting stops intake at once, deletes the stored tokens and asks the provider to revoke them.

Integrations never decide what a delivery means. They hand a provider-neutral notice to the module that registered for it (lead capture first, conversations later).

## A. Overview

| | |
|---|---|
| Module | MOD-INT, `apps/api/src/integrations/` (adapters in `adapters/<provider>/`), schema `packages/database/src/schema/integrations.ts` |
| Layer | Above Tenancy and Audit; uses Platform. Depends on no business module. ACQ and COM depend on it |
| Release | Lead-capture slice (D117): built in milestone M13 after M12-C01 to C05. API keys built with S8b |
| In scope | Provider registry and descriptors; connections and their states; sealed credentials and token refresh; OAuth authorization; custom-webhook connections and signing secrets; per-connection and per-provider webhook intake; account routes; delivery hand-off to consumers; health, deliveries list and replay; sync-run records; disconnect and erasure; API keys (designed) |
| Out of scope | Lead mapping, sources, forms and the connect wizard's later steps (S8a); mailboxes and messaging (S7); the public API's operations (S8b); provider-specific facts (verification notes, §15) |
| Owned data | `integration_connections`, `integration_credentials`, `integration_account_routes`, `integration_oauth_states`, `integration_sync_runs`, `api_keys` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-INT-001 | A provider registry in code: each provider has a descriptor, an adapter and a verification note; only providers whose app credentials are configured are offered | M13 |
| REQ-INT-002 | Owners and Admins list, view, rename and disconnect a workspace's connections; every change is audited | M13 |
| REQ-INT-003 | Connect a provider through OAuth: one-time state bound to member, workspace and session, PKCE where supported, exact redirect, consent scopes shown first, no open redirect | M13 |
| REQ-INT-004 | Create a custom-webhook connection with a per-connection intake address and a signing secret shown once; rotate the secret with an overlap period | M13 |
| REQ-INT-005 | Store every credential sealed by the vault (B5); refresh tokens single-flight; mark a connection `NEEDS_REAUTH` when refresh is refused; revoke at the provider on disconnect, best effort | M13 |
| REQ-INT-006 | Receive webhooks through the public guard (B6) and the inbound ledger (B7) on a per-connection address or a per-provider address resolved through account routes | M13 |
| REQ-INT-007 | Hand each verified delivery to its registered consumer as provider-neutral notices, and record the consumer's outcome on the ledger row | M13 |
| REQ-INT-008 | Show each connection's health, recent deliveries and failures; let an authorized member replay a failed delivery | M13 |
| REQ-INT-009 | Offer consumers provider calls through adapter ports (discovery, subscriptions, fetch, backfill) running on the safe HTTP client (B4), and record backfill and reconciliation runs | M13 |
| REQ-INT-010 | API keys: create with a ceiling and expiry, show the secret once, store a hash, revoke, record last use; requests authenticate as an `INTEGRATION` principal | S8b build |
| REQ-INT-011 | Erasure removes every connection, credential, route, state, run and key of the workspace, after asking providers to revoke tokens | M13 |

## C. Stories

| ID | Story | REQs |
|---|---|---|
| US-INT-001 | As an Owner, I want to connect our ad account once, so that leads arrive without anyone copying them | 001, 003, 006 |
| US-INT-002 | As an Admin, I want a webhook address for our own website, so that its enquiries become leads | 004, 006 |
| US-INT-003 | As an Admin, I want to see when a connection stops working and why, so that we don't lose leads silently | 005, 008 |
| US-INT-004 | As an Admin, I want to retry a delivery that failed, so that a fixed problem doesn't cost us the lead | 008 |
| US-INT-005 | As an Owner, I want disconnecting to stop everything and remove the tokens, so that a former provider keeps no access | 002, 005 |

## E. Rules

| ID | Rule |
|---|---|
| BR-INT-001 | Only providers in the code registry exist. A provider is offered only when its app credentials are configured on the server; custom webhook needs none Providers that need no server credentials (custom webhook, Google Ads lead forms) are always offered (D123). Staff can also store credentials in the platform admin, which win over the server's, and switch a provider off: it is not offered then, its connections are not used and stay as they are (D225) |
| BR-INT-002 | Managing integrations needs `integrations.manage`; viewing them needs `integrations.read`. Both for Owner and Admin only (D119); neither is delegable (D117). |
| BR-INT-003 | Connection states: `ACTIVE`, `ERROR`, `NEEDS_REAUTH`, `SUSPENDED`, `REVOKED`. Allowed: `ACTIVE ↔ ERROR` (automatic), `ACTIVE` or `ERROR → NEEDS_REAUTH` (automatic, when the provider refuses the credentials), `NEEDS_REAUTH → ACTIVE` (reauthorize), `ACTIVE`, `ERROR` or `NEEDS_REAUTH ↔ SUSPENDED` (system, follows the workspace), any non-final state `→ REVOKED` (disconnect). `REVOKED` is final |
| BR-INT-004 | Only an `ACTIVE` or `ERROR` connection receives deliveries or makes provider calls. Deliveries to any other state get the guard's uniform 404 (BR-PLT-011) |
| BR-INT-005 | An external account (a page, ad account or advertiser) has at most one active route across all workspaces. A second workspace's connect attempt fails with `EXTERNAL_ACCOUNT_IN_USE`, naming no other workspace. |
| BR-INT-006 | A connection acts as an `INTEGRATION` principal (Platform §12) whose ceiling is the provider capability's permissions (for a lead source: `leads.create`, `leads.assign`) intersected with the creator's permissions at creation. Its visibility is `NONE` |
| BR-INT-007 | A workspace connection keeps working when its creator is deactivated or loses their role. The connection page shows who created it. |
| BR-INT-008 | Secrets (tokens, signing secrets, API key secrets) are shown at most once, at creation or rotation, and never again. They are never logged, audited, evented or returned later (BR-PLT-010) |
| BR-INT-009 | A custom-webhook delivery is accepted only with a valid `Folio-Signature` over its timestamp and raw body, signed with a current secret, and a timestamp within 5 minutes of the server's clock. After a rotation the previous secret stays valid for 24 hours. Delivery IDs are unique per connection. The ID is not signed, so a copied request under another ID counts again within those 5 minutes (D202). |
| BR-INT-010 | Replay is allowed only for `FAILED` deliveries, by a member with `integrations.manage`. It re-queues the delivery and never edits it. **Addition (D123):** a delivery `REJECTED` only with `SOURCE_NOT_CONFIGURED` or `SOURCE_NOT_ACTIVE` may also be replayed once its source is active, while the ledger still holds its payload. |
| BR-INT-011 | A disconnect, a suspension or an erasure never waits on the provider: revocation runs afterwards with retries, and its failure is logged, not shown as a failed disconnect |
| BR-INT-012 | Provider payloads, IDs and error codes stay inside adapters. `public.ts` exposes only the provider-neutral types of §11 (P3) |

Audited actions (Audit `append`, member or system actor): `integration.connected`, `integration.renamed`, `integration.reauthorized`, `integration.secret-rotated`, `integration.disconnected`, `integration.status-changed` (system), `integration.delivery-replayed`, `api-key.created`, `api-key.revoked`. Change sets hold provider code, display name, status and scopes; never secrets.

## F. Database design

All tables: `workspace_id` with composite tenant keys `(workspace_id, id)`, RLS on `app.workspace_id` unless stated, grants to `folio_app` only as listed. Migrations add tables only (expand).

**`integration_connections`**

| Column | Type | Null | Rule |
|---|---|---|---|
| `id` | uuid | no | PK; unique `(workspace_id, id)` |
| `workspace_id` | uuid | no | FK `workspaces` |
| `provider` | text | no | A registry code, at most 50 characters |
| `scope` | text | no | `WORKSPACE`. `PERSONAL` for mailboxes (S7) and calendars (M26-C02) |
| `display_name` | text | no | 1–100 characters, trimmed. Default from the account name |
| `external_account_id` | text | yes | The provider's account ID for OAuth connections; null for custom webhooks |
| `external_account_name` | text | yes | At most 200 characters, as the provider reported it |
| `granted_scopes` | text[] | no | Empty for custom webhooks |
| `intake_public_id` | text | yes | 22-character base64url of 128 random bits, for per-connection intake. Not a secret: signatures protect the address |
| `intake_public_id_hash` | bytea | yes | SHA-256 of `intake_public_id`, unique; the guard's lookup key |
| `status` | text | no | BR-INT-003 |
| `status_reason` | text | yes | Code from a closed list (`REFRESH_REFUSED`, `PROVIDER_ERRORS`, `WORKSPACE_SUSPENDED`, `SUBSCRIBE_FAILED` (D125), …). Delivery rejection reasons add `LEAD_NOT_FOUND` (D127) |
| `ceiling` | text[] | no | BR-INT-006, frozen at creation |
| `grant_id` | uuid | yes | Shared by the connections created from one provider authorization (D127). A refused grant marks all of them `NEEDS_REAUTH`; reauthorizing one replaces the credentials of all; the provider grant is revoked only when the last non-revoked connection holding it is disconnected |
| `provider_subscription_id` | text | yes | At most 200; the provider's ID for this connection's webhook subscription, used to unsubscribe (D127) |
| `created_by_membership_id` | uuid | no | Composite FK to memberships |
| `last_success_at`, `last_error_at` | timestamptz | yes | Updated at most once a minute per connection |
| `last_error_code` | text | yes | Closed list |
| `version` | integer | no | Optimistic concurrency |
| `created_at`, `updated_at`, `revoked_at` | timestamptz | `revoked_at` yes | `revoked_at` set exactly when `REVOKED` |

Checks: status in the list; `revoked_at` set exactly when `REVOKED`; `intake_public_id` and its hash both set or both null. Indexes: `(workspace_id, provider, status)`; unique `intake_public_id_hash`. Context-keyed policy: SELECT of the single row whose `intake_public_id_hash` equals `app.public_target_hash` (B6), returning only `id`, `workspace_id`, `provider` and `status` through a view with `security_barrier`.

**`integration_credentials`** (separate so that listing connections never reads secrets)

| Column | Type | Rule |
|---|---|---|
| `workspace_id`, `connection_id` | uuid | Composite FK to connections, `ON DELETE CASCADE` |
| `purpose` | text | `oauth.access`, `oauth.refresh`, `webhook.signing-secret`, `webhook.signing-secret.previous`, `webhook.shared-key`, `webhook.shared-key.previous` (D123) |
| `key_version`, `wrapped_key`, `nonce`, `ciphertext` | int, bytea ×3 | Sealed value (Platform §16); binding `workspaceId | purpose | connectionId` |
| `expires_at` | timestamptz null | Access token expiry; for the previous signing secret, the end of the overlap |
| `updated_at` | timestamptz | Compare-and-set guard for refresh |

PK `(workspace_id, connection_id, purpose)`. Registered as a `sealed-secret-holder` (B2) for key rotation.

**`integration_account_routes`**

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | PK |
| `provider`, `external_account_id` | text | The route key |
| `route_key_hash` | bytea | SHA-256 of `provider|external_account_id`, for the context-keyed lookup |
| `workspace_id`, `connection_id` | uuid | Composite FK to connections |
| `status` | text | `ACTIVE`, `RELEASED` |
| `created_at`, `released_at` | timestamptz | |

Unique `(provider, external_account_id) WHERE status = 'ACTIVE'` (BR-INT-005). RLS: workspace rows by `app.workspace_id`; SELECT of the one active row whose `route_key_hash` equals `app.route_key_hash`, a setting used only by the delivery resolver and never combined with another (as D31).

**`integration_oauth_states`**

| Column | Type | Rule |
|---|---|---|
| `id` | uuid | PK |
| `workspace_id`, `membership_id` | uuid | Who started it |
| `session_hash` | bytea | SHA-256 of the session ID that started it |
| `provider` | text | |
| `state_hash` | bytea | SHA-256 of the 256-bit state sent to the provider; unique |
| `pkce_verifier` | sealed columns, null | Sealed with purpose `oauth.pkce`; null for providers that do not support PKCE (D125) |
| `pending_grant` | sealed columns, null | A provider user token kept only while the member picks accounts (purpose `oauth.pending-user`), at most 30 minutes; deleted when the picker completes or expires (D125) |
| `reauthorize_connection_id` | uuid null | Set when reauthorizing |
| `expires_at`, `consumed_at` | timestamptz | 10 minutes; single use |

Context-keyed policy on `app.oauth_state_hash` for the callback, which arrives before the workspace is known from the URL. Purged daily after expiry (Platform §9).

**`integration_sync_runs`**

| Column | Type | Rule |
|---|---|---|
| `id`, `workspace_id`, `connection_id` | uuid | |
| `kind` | text | `BACKFILL`, `RECONCILE` |
| `requested_by_kind`, `requested_by_id` | text, uuid null | Principal kind and ID (member or system) |
| `status` | text | `QUEUED`, `RUNNING`, `COMPLETED`, `FAILED`, `CANCELLED` |
| `cursor` | jsonb | At most 4 KiB, adapter-opaque; enables resume |
| `received`, `duplicates`, `failed` | integer | Counters |
| `error_code` | text null | |
| `created_at`, `started_at`, `finished_at` | timestamptz | |

One `RUNNING` run per connection and kind (partial unique index). Items found by a run go into the inbound ledger with source `sync.<provider>`, so they deduplicate with webhook deliveries through the consumer's own uniqueness.

**`api_keys`** (built with S8b)

| Column | Type | Rule |
|---|---|---|
| `id`, `workspace_id` | uuid | |
| `name` | text | 1–100 characters |
| `prefix` | text | 8 characters, shown in lists, unique across workspaces (D181) |
| `secret_hash` | bytea | SHA-256 of the 256-bit secret (a fast hash is right for a high-entropy random secret) |
| `ceiling` | text[] | Delegable permissions ∩ creator's permissions (BR-PLT-006) |
| `visibility` | text | `NONE` or `WORKSPACE` (only an Owner or Admin creator may grant `WORKSPACE`) |
| `created_by_membership_id` | uuid | |
| `expires_at` | timestamptz | Required. At most 1 year (BR-INT-013) |
| `last_used_at`, `revoked_at`, `created_at` | timestamptz | `last_used_at` written at most once a minute |

Lookup is by `prefix` through a context-keyed policy on `app.api_key_prefix`, followed by a constant-time hash comparison.

Purgers (B2 `purge`, ordered after ACQ's): keys, runs, states, routes, credentials, connections. Before deleting credentials, each connection's revocation is attempted between batches, outside any transaction, with the safe HTTP client's timeouts (BR-INT-011).

## G. API

The conventions of the existing API apply: workspace-scoped paths, the `{data: …}` envelope, structured errors with the request ID, `expectedVersion` on changes, CSRF and Origin checks on unsafe requests, cursor pagination with at most 100 items. The YAML is written in `docs/openapi/modules/integrations.yaml` at chore time.

| Operation ID | Method and path | Permission | Request | Success | Errors |
|---|---|---|---|---|---|
| `listIntegrationProviders` | GET `/{workspaceId}/integrations/providers` | `integrations.read` | — | 200 `[{code, name, category, authKind, capabilities, connectionCount, attentionCount}]`, enabled providers only | 403 |
| `listIntegrationConnections` | GET `/{workspaceId}/integrations/connections` | `integrations.read` | `provider?`, `status?`, `cursor?`, `limit?` | 200 page of connections (no secrets) | 400, 403 |
| `getIntegrationConnection` | GET `/{workspaceId}/integrations/connections/{connectionId}` | `integrations.read` | — | 200 connection with health and, for webhooks, the intake address | 404 |
| `startOAuthConnection` | POST `/{workspaceId}/integrations/connections/oauth` | `integrations.manage` | `{provider}` | 200 `{authorizationUrl, expiresAt}` | 400 `PROVIDER_NOT_AVAILABLE`, 403, 429 |
| `completeOAuthConnection` | GET `/oauth/{provider}/callback` | Signed-in member who started it | `code`, `state` (or `error`) from the provider | 303 to `/w/{workspaceId}/settings/integrations/{connectionId}`; failures 303 to the list with `?error=<code>` | Codes: `OAUTH_STATE_INVALID`, `OAUTH_DENIED`, `EXTERNAL_ACCOUNT_IN_USE`, `ACCOUNT_MISMATCH` (reauthorize, D152), `PROVIDER_UNAVAILABLE` |
| `createWebhookConnection` | POST `/{workspaceId}/integrations/connections/webhook` | `integrations.manage` | `{displayName}`, `Idempotency-Key` required | 201 `{connection, signingSecret}` (secret only here) | 400, 403 |
| `updateIntegrationConnection` | PATCH `/{workspaceId}/integrations/connections/{connectionId}` | `integrations.manage` | `{expectedVersion, displayName}` | 200 | 400, 404, 409 `VERSION_CONFLICT`, 409 `CONNECTION_REVOKED` |
| `rotateWebhookSecret` | POST `…/{connectionId}/rotate-secret` | `integrations.manage` | `{expectedVersion}` | 200 `{signingSecret, previousValidUntil}` | 404, 409 |
| `reauthorizeConnection` | POST `…/{connectionId}/reauthorize` | `integrations.manage` | `{expectedVersion}` | 200 `{authorizationUrl, expiresAt}` | 404, 409 `CONNECTION_REVOKED` |
| `disconnectConnection` | POST `…/{connectionId}/disconnect` | `integrations.manage` | `{expectedVersion}` | 200 (status `REVOKED`) | 404, 409 |
| `listConnectionDeliveries` | GET `…/{connectionId}/deliveries` | `integrations.read` | `status?`, `cursor?`, `limit?` | 200 page `[{id, receivedAt, status, errorCode, attempts}]` (no payload) | 400, 404 |
| `replayDelivery` | POST `…/{connectionId}/deliveries/{deliveryId}/replay` | `integrations.manage` | — | 202 | 404, 409 `DELIVERY_NOT_REPLAYABLE` |
| `listApiKeys`, `createApiKey`, `revokeApiKey` | `/{workspaceId}/api-keys…` | `integrations.manage` | Name, ceiling, visibility, expiry | 201 with the secret once | Built with S8b |

**Public intake** (no session, through B6, never under the workspace path):

| Route | Use | Behaviour |
|---|---|---|
| POST `/hooks/c/{publicId}` | Custom webhook; providers that allow an address per subscription | Lookup by public ID; verify; ledger; 200 `{received: true}`. Any failure before the ledger: the uniform 404 |
| POST `/hooks/p/{provider}` | Providers that send every customer's events to one address | Verify with the provider app's secret; one ledger row per notice, routed through the account route while answering (D152); unrouted notices `REJECTED` `ROUTE_NOT_FOUND`; 200 |
| GET `/hooks/p/{provider}` | Subscription handshake, only if the provider's verification note requires one | Answered by the adapter's `handshake`, with the app's verify token from configuration |

**Custom-webhook contract** (for the customer's developers; documented on the connection page): headers `Folio-Timestamp` (Unix seconds), `Folio-Signature: v1=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`, optional `Folio-Delivery-Id` (1–200 characters; without it the body's SHA-256 is the delivery ID). Body JSON, at most 256 KiB. Breaking-change assessment: new operations and routes only.

## H. Cross-module contracts

| Offered (`integrations/public.ts`) | Used by | Behaviour |
|---|---|---|
| `registerConsumer(capability, consumerName)` and the event `EVT-integrations.delivery-received.v1 {deliveryId, connectionId, capability}` | ACQ (S8a), COM (S7) | A consumer registers at start-up for a capability (`lead-source`, `mailbox`, `calendar`); one event per verified delivery |
| `notices(uow, deliveryId) → NormalizedNotice[]` | Consumers | Parses the stored payload through the adapter; provider-neutral (§11) |
| `completeDelivery(uow, deliveryId, outcome)` | Consumers | Sets the ledger status in the consumer's unit of work (`PROCESSED`, `REJECTED` with a code) |
| `fetch(connectionId, notice)`, `discover(connectionId, …)`, `subscribe`, `unsubscribe`, `startSyncRun` | Consumers, outside any transaction | Adapter calls through B4, with credentials opened just for the call and refreshed when needed |
| `principalFor(uow, connectionId) → IntegrationPrincipal` | Consumers | The connection as an `INTEGRATION` principal, reconfirmed (`ACTIVE` or `ERROR`) |
| `principal-resolver` participant | Tenancy (B1) | Resolves connections and, from S8b, API keys |
| `purge`, `sealed-secret-holder` participants | Platform | Erasure and key rotation |

| Used | Purpose |
|---|---|
| TEN `can`, `assertActiveMember`, `describeMembers` | Authorization; who created a connection |
| AUD `append` | BR-INT audited actions |
| PLT B2, B4, B5, B6, B7, outbox, jobs, idempotency, rate limits | Mechanisms |

Events: `EVT-integrations.delivery-received.v1`, promoted with its first consumer (ACQ, S8a) as D28 requires. A connection-status event for notifications waits for MOD-NTF (S6).

## 11. Adapter ports

```ts
interface ProviderDescriptor {
  code: string; name: string; category: "LEAD_SOURCE" | "MAILBOX" | "CALENDAR" | "MESSAGING";
  authKind: "OAUTH2" | "SHARED_SECRET"; intake: "PER_CONNECTION" | "PER_APP" | "NONE";
  capabilities: ReadonlyArray<"discovery" | "subscriptions" | "fetch" | "backfill">;
  allowedHosts: readonly string[]; scopes: readonly string[]; appConfig: readonly string[]; // env var names
  ceilingByCapability: Record<string, readonly Permission[]>;
  verification: { notePath: string; verifiedOn: string }; // §15; registration fails without it
}
interface Authorizer { authorizationUrl(input): URL; exchange(code, verifier): Promise<GrantedCredentials>; refresh?(creds): Promise<GrantedCredentials>; revoke?(creds): Promise<void>; account(creds): Promise<ExternalAccount>; }
interface WebhookVerifier { verify(raw: Buffer, headers: Headers, secrets: Buffer[]): VerifiedDelivery; handshake?(query): string | null; bodiless?: boolean; /* proof and content are in the headers */ }
interface DeliveryParser { externalDeliveryId(v: VerifiedDelivery): string; routeKeys(v): ExternalAccountRef[]; notices(v): NormalizedNotice[]; }
interface AccountDiscovery { accounts(conn): AsyncIterable<ExternalAccount>; children(conn, accountId, kind: "form"): AsyncIterable<ExternalChild>; }
interface Subscriptions { subscribe(conn, accountId): Promise<void>; unsubscribe(conn, accountId): Promise<void>; }
interface Fetcher { fetch(conn, notice): Promise<NormalizedPayload>; backfill(conn, childId, since, cursor): AsyncIterable<NormalizedPayload>; }
```

`NormalizedNotice` carries `{kind, externalAccountId, externalChildId?, externalObjectId, occurredAt, payload?: NormalizedPayload}`; `NormalizedPayload` for a lead is the `NormalizedLeadSubmission` of the lead-capture plan §3. A port contract test suite runs against a fake adapter and every real one (P3).

## 12. Flows

**OAuth connect.** `startOAuthConnection` checks the permission, the provider being enabled and a rate limit (10 per member per 10 minutes, D119), then stores a state (256 random bits, hashed) with a sealed PKCE verifier when the provider supports PKCE and returns the provider's URL. The web app navigates the whole page there. On the callback: (1) the session must belong to the member who started it, and the session hash must match; (2) the state must be unexpired and unused, and is consumed in the same transaction that reads it; (3) the code is exchanged through the adapter outside any transaction; (4) in one transaction: re-check the member still holds `integrations.manage`, check the route (BR-INT-005), create the connection, seal its credentials, create the route, audit `integration.connected`. The redirect target is always a fixed path built from the stored workspace and connection IDs, never from a query parameter.

**Account picker (D125).** For a provider whose login covers several accounts (Meta Pages), step 4 is replaced: the exchanged user grant is sealed on the state row as `pending_grant` and the member is sent to a picker that lists the accounts through it. Confirming creates one connection per chosen account, each in its own transaction with the step-4 checks and its own account credentials; a subscription call follows outside the transaction, and its failure leaves that connection `ERROR` with `SUBSCRIBE_FAILED` and a Retry. The pending grant is deleted when the picker completes or after 30 minutes, so only account credentials are kept.

**Custom webhook.** `createWebhookConnection` creates the connection, its public ID and a 256-bit signing secret (sealed), and returns the secret once. Rotation moves the current secret to the previous purpose with a 24-hour expiry and creates a new one.

**Delivery.** An adapter may remove secret fields (such as a shared key in the body) from the payload before the ledger stores it (D123). B6 resolves the target (per-connection) or verifies the provider app signature (per-app), the adapter verifies, B7 stores the delivery. A verified batch is split into one ledger row per notice, each committed before the response (D152): for per-app intake because one batch can hold accounts of different workspaces (D125), and for every intake so that each notice deduplicates and fails on its own (D127). An adapter whose provider documents no signature for a delivery fetches each object from the provider before it is used and ignores the delivered values; an object the provider does not return is `REJECTED` with `LEAD_NOT_FOUND` (D127). The Platform handler for `hook.*` and `sync.*` sources, registered by INT, resolves the route when needed, checks the connection is receiving (BR-INT-004, otherwise `REJECTED` with `CONNECTION_INACTIVE`), and emits `delivery-received` for the capability's consumer. A delivery whose route is not found is `REJECTED` with `ROUTE_NOT_FOUND`.

**Token refresh.** Before a call, an access token expiring within 5 minutes is refreshed. Refresh is single-flight per connection through a Redis lock (60 s). The new tokens are written only if `updated_at` is still the value read before the call (compare-and-set), so two refreshes never overwrite each other. A refusal (the provider says the grant is invalid) moves the connection to `NEEDS_REAUTH`; network errors count toward `ERROR`.

**Health.** `ACTIVE → ERROR` after 5 consecutive failed provider calls or processing failures, `ERROR → ACTIVE` on the next success (D119). A rejected delivery does not count; only `ACTIVE` and `ERROR` change (D153). Replay takes a `FAILED` delivery whose payload is still kept back to `RECEIVED` and through the whole pipeline again. The page reads the last 24 hours of delivery counts by status from the ledger through Platform's public summary.

**Disconnect.** In one transaction: status `REVOKED`, routes `RELEASED`, signing secrets deleted, the audit entry, and a revocation job scheduled. A `REVOKED` connection's tokens are never used for anything but revocation. The job unsubscribes and revokes at the provider with retries (Platform §7), then deletes the remaining credentials whatever the outcome. For a connection with a `grant_id`, the job only unsubscribes while another non-revoked connection holds the same grant, and revokes the grant with the last one (D127). New deliveries get the uniform 404 at once.

## I. Authorization and security

| Permission | Owner | Admin | Manager | Rep | Delegable |
|---|---|---|---|---|---|
| `integrations.read` | ✓ | ✓ | | | No |
| `integrations.manage` | ✓ | ✓ | | | No |

Approved (BR-INT-002, D119).

**Threats** (threat-model section 3g on acceptance):

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-80 | S | An attacker completes an OAuth flow into a victim's workspace (login CSRF, state swap) | State bound to member, session and workspace; single use; 10-minute expiry; PKCE | AC-INT-004, AC-INT-005 | Low |
| TM-81 | I | Open redirect through the callback | Fixed redirect paths from stored IDs only | AC-INT-006 | Low |
| TM-82 | E | A Manager or Rep connects a provider or reads its settings | `integrations.*` for Owner and Admin only; non-delegable | AC-INT-001 | Low |
| TM-83 | S | Forged custom-webhook deliveries create leads | HMAC over timestamp and body; constant-time comparison; 5-minute window; secret shown once | AC-INT-009, AC-INT-010 | Low; a leaked secret is valid until rotated |
| TM-84 | T | A delivery for workspace A is routed to workspace B | One active route per external account; route lookup by hash setting only | AC-INT-012, AC-INT-013 | Low |
| TM-85 | I | A second workspace learns that an account is connected elsewhere | `EXTERNAL_ACCOUNT_IN_USE` names no workspace; the check runs only after the connecting member has proved access at the provider | AC-INT-012 | Low: reveals only that the account they control is in use |
| TM-86 | I | Tokens leak through the API, logs or audit | Separate credentials table; sealed values; nothing returned after creation | AC-INT-008, AC-PLT-044 | Low |
| TM-87 | T | Two refreshes race and store an outdated token | Single-flight lock and compare-and-set | AC-INT-014 | Low |
| TM-88 | D | A provider stays down and intake stops silently | `ERROR` and `NEEDS_REAUTH` shown on the page and in the list's attention count | AC-INT-015 | Medium until notifications (S6) |
| TM-89 | R | Nobody can tell who connected or disconnected a provider | Audited actions with the member | AC-INT-002 | Low |
| TM-90 | E | A connection acts beyond lead capture | Ceiling from the capability ∩ creator; visibility `NONE` | AC-INT-016 | Low |
| TM-91 | I | A revoked connection keeps receiving or calling | Status checked at intake, at hand-off and before every call | AC-INT-011 | Low |

## J. UI and UX

Mockup: [design/mockups/settings-integrations.html](../../../design/mockups/settings-integrations.html) and [settings-integration-detail.html](../../../design/mockups/settings-integration-detail.html), in the approved design system (D78): the Settings page with horizontal tabs, tables over cards, the settings two-column sections.

| View | Route | Content |
|---|---|---|
| Integrations | `/w/{workspaceId}/settings/integrations` (new Settings tab, shown only to members with `integrations.read`) | Search; one table of enabled providers with category, status ("2 connections", "1 needs attention", "Not connected") and a Connect or Manage action; below it, the workspace's connections with provider, name, status badge, last activity |
| Connection | `/w/{workspaceId}/settings/integrations/{connectionId}` | Header with status and actions (Rename, Reauthorize when `NEEDS_REAUTH`, Rotate secret for webhooks, Disconnect). Sections: Details (provider, account, connected by and on, permissions it may use); Intake (webhook address with copy, signing instructions and example); Health (last success, last error in plain words, deliveries in the last 24 hours by status); Recent deliveries (table with status, time, error, Retry for failed ones) |
| Create webhook | Dialog from the list | Name, then a second step showing the address and the secret once, with Copy and "I have stored the secret" before closing |
| Rotate secret, Disconnect | Dialogs | State the consequences: the old secret works for 24 hours; disconnecting stops intake now and removes tokens |

States, per [ui-ux.md §10](../../ui-ux.md#10-complete-ui-states): layout-shaped skeletons first; empty ("No connections yet" with the two most useful actions); failed refresh keeps data with `RefreshFailure`; a connection in `ERROR` or `NEEDS_REAUTH` shows a banner with the next step; OAuth return errors show a dismissible banner from the `error` code. Buttons use `Button pending` and prevent double submits; dialogs stay open until the server answers. Provider marks are shown as neutral monograms until each provider's brand guidelines are checked (`[OPEN]`, with the verification notes). Members without `integrations.read` don't see the tab, and a direct URL shows the same not-found page as other hidden resources.

## K. Non-functional

| Item | Target (proposed) |
|---|---|
| Intake acknowledgement | p95 under 150 ms including verification, on the target host |
| Delivery hand-off (ledger to `delivery-received`) | p95 under 5 s with an idle queue |
| Connection page load | Within the M08 budgets for detail pages |
| Provider calls | Platform §15 limits; a provider's queue has concurrency 2 per connection and 10 per provider (D119) |

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-INT-001 | Integration | Permissions per role; non-delegable; tab and routes hidden; audit entries |
| TC-INT-002 | Integration with a fake provider | OAuth: state binding, expiry, single use, session mismatch, PKCE, denied consent, fixed redirects, route conflict |
| TC-INT-003 | Integration | Custom webhook: create, secret once, signature, window, rotation overlap, uniform 404s |
| TC-INT-004 | Integration | Per-app intake: route resolution, unknown route, conflicting connect attempts, release on disconnect |
| TC-INT-005 | Integration | Credentials: sealed at rest, never returned, refresh single-flight and compare-and-set, `NEEDS_REAUTH` on refusal |
| TC-INT-006 | Integration | Hand-off: consumer registration, notices, outcomes on the ledger, inactive connections rejected, replay of failed only |
| TC-INT-007 | Integration | Health transitions, counts, disconnect, revocation job retries, erasure order |
| TC-INT-008 | Contract | Port contract suite against the fake adapter (and each real adapter in S8a) |
| TC-INT-009 | Browser | Integrations page and connection page: states, dialogs, secret shown once, keyboard and screen-reader labels, 390 px and 1440 px |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-INT-001 to AC-INT-021.

## M. Plan (milestone M13 "Lead capture", INT part; chores in the [roadmap](../../implementation-plan.md#m13--lead-capture))

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M13-C01 | Schema, registry with the custom-webhook descriptor, permissions, list and detail operations, Integrations settings pages (read-only) | AC-INT-001, 003, 021 | M12-C01, C02 |
| M13-C02 | Custom webhook: create, secret, rotation, per-connection intake, hand-off and consumer registration | AC-INT-002, 007, 009, 010, 017 | M12-C03, C04 |
| M13-C03 | OAuth framework, credentials, refresh, reauthorize, disconnect and revocation, per-app intake and routes | AC-INT-004–006, 008, 011–014, 016 | M12-C05; the first OAuth provider's verification note (S8a) |
| M13-C04 | Health, deliveries list, replay, sync-run records, erasure | AC-INT-015, 018–020 | M13-C02 |

ACQ's chores (S8a) follow M13-C02, so the custom webhook produces leads end to end before any OAuth provider.

## 15. Provider verification note (format)

Each provider gets `docs/integrations/providers/<code>.md` before its adapter is specified. Registration in code fails without `verification.notePath` and `verifiedOn`.

| Section | Content |
|---|---|
| Header | Provider, capability, **verified on** (date), the reviewer, the official documentation links used (no blog posts or answers) |
| Developer app | What Folio must register; app review or business verification and how long it takes; data-use terms that apply |
| Authorization | Grant type, PKCE support, scopes needed and why, token lifetimes, refresh behaviour, revoke endpoint |
| Accounts | How accounts, pages or advertisers are listed; ID formats and whether they are unique per provider |
| Delivery | Webhook or polling; per-app or per-subscription address; handshake; signature method and secret; whether the notice carries the data or needs a fetch; retry behaviour; ID uniqueness |
| Limits | Rate limits, back-off signals, payload sizes |
| Data | Fields delivered and how they map to the normalized types; consent and retention terms |
| Open issues | Anything unclear, with the question to ask the provider |
| Expiry | Re-verify before each adapter change and at least yearly |

## N. Readiness

**Ready** for M13 once M12-C01 to C05 exist.

- [x] Specification approved, including BR-INT-002 (Owner and Admin only), BR-INT-005 (one route per external account), BR-INT-007 (connections survive their creator), BR-INT-009 (5-minute window, 24-hour overlap), BR-INT-010 (Admins replay failed deliveries) and the numbers (D119)
- [x] Mockups reviewed (D119)
- [x] Applied: acceptance criteria, documentation check, roadmap M13, traceability matrix, module registry, Tenancy permissions, database design, threat model §3g, deployment

`[OPEN]`, not blocking M13: API key maximum lifetime and per-key limits (S8b); provider brand marks (with each verification note). The event `EVT-integrations.delivery-received.v1` is promoted with its first consumer (S8a).

## S8b extensions: proposed (D134)

Status: **Proposed 2026-12-21 (D134, session S8b, and D133 for personal mailbox connections, written under D128). Accepted 2026-12-21 (D150).** Everything above this heading is unchanged. Builds REQ-INT-010 (API keys, designed above) and adds the public API (CAP-062) and personal connections for mailboxes (needed by [Conversations](../conversations/specification.md)).

### In plain terms

An Owner or Admin creates an **API key** for a tool the business uses (a booking system, a website backend). The key is shown once, can do only what was chosen when it was made, and stops working on its expiry date or when revoked. With it, the tool uses Folio's **public API**: a small, stable set of operations on leads, contacts and companies that is promised not to break. Separately, any member may connect **their own mailbox**; that connection belongs to them.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-INT-012 | A curated public API (v1) offers list, read, create and update of leads, contacts and companies to API keys, in its own contract bundle with a compatibility promise, cursor pagination, required idempotency keys on writes, per-key rate limits and audit as the key | M19 |
| REQ-INT-013 | Any member connects a provider with the `mailbox` capability as a personal connection for themself; it is visible to them and to Owners and Admins, who may disconnect it; it stops when its owner leaves | M18 |

### Rules

| ID | Rule |
|---|---|
| BR-INT-013 | **API key lifetime** at most 1 year (D134, the recommendation in `api_keys.expires_at`); the creator picks 30, 90, 180 or 365 days. A key past `expires_at` or revoked authenticates nothing (401, identical for unknown keys) |
| BR-INT-014 | **Ceiling.** Chosen from the delegable permissions of leads, contacts and companies (D117) that the creator holds; visibility `NONE` (create only) or `WORKSPACE` (Owner or Admin creator). The key acts as an `INTEGRATION` principal; created records have no owner unless the request names an active member and the ceiling has the matching `*.assign`. Only `leads.assign` is delegable, so contacts and companies made by a key always start unassigned and a key cannot change their owner (D182) |
| BR-INT-015 | **Authentication.** `Authorization: Bearer fk_<prefix>_<secret>` only; cookies are ignored and never set; CORS is off; HTTPS only. Lookup by prefix, constant-time hash comparison, `last_used_at` at most once a minute. At most 20 active keys per workspace (proposed); with billing on, the plan's `api_keys` (D191) |
| BR-INT-016 | **Public API v1.** Operations: `list`, `get`, `create`, `update` for leads, contacts and companies, with the same validation, rules and input fields as the internal operations (custom fields included). Every write needs `Idempotency-Key`. Pagination by cursor, at most 100 per page. Per-key limit: B6's default of 600 requests per minute (Platform §17) until measured, and twice that per client address, checked before the key (D182). Changes to v1 are additive only; removing or changing anything needs v2 and a deprecation period `[OPEN]` (proposed 6 months) |
| BR-INT-017 | **Audit.** Every write through the public API is audited by the owner module with actor kind `INTEGRATION` and the key's ID; key creation and revocation are audited by Integrations (`api-key.created`, `api-key.revoked`), never with the secret |
| BR-INT-018 | **Personal connections** (D133). For providers with the `mailbox` capability, a member with `mailbox.connect` creates a connection with `scope = PERSONAL` and themself as `owner_membership_id`. The same holds for the `calendar` capability with `meetings.write`; a calendar is only ever personal. BR-INT-002 (Owner and Admin only) still applies to every other connection. The membership-deactivated consumer disconnects the owner's personal connections. Connection views carry `scope`, and Owners and Admins see personal connections marked as such (D173) |

### Database

`api_keys` as designed above (built now). `integration_connections` gains `scope` (`WORKSPACE`, `PERSONAL`; existing rows `WORKSPACE`) and `owner_membership_id` (set exactly when `PERSONAL`).

### API

| Operation ID | Method and path | Permission | Notes |
|---|---|---|---|
| `listApiKeys`, `createApiKey`, `revokeApiKey` | `/{workspaceId}/api-keys…` | `integrations.manage` | As designed above; 400 `CEILING_NOT_ALLOWED`, `EXPIRY_TOO_LONG`; 409 `KEY_LIMIT` |
| Public v1 | `/public/api/v1/{leads \| contacts \| companies}[/{id}]` | API key ceiling | Separate bundle `docs/openapi/public/v1/` with its own operation IDs (`publicListLeads`, `publicGetLead`, `publicCreateLead`, `publicUpdateLead`, and the same for contacts and companies). An update also needs the matching `*.read`, because it answers with the record. `publicCreateLead` takes `owner: "route"`, which needs `leads.assign` (D189). The published contract is `published.json`; `pnpm api:check` fails when the current one removes or changes anything (D182) |

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-143 | S | A leaked API key is used by someone else | Expiry, revocation, last-used shown, minimal ceiling, audit by key | AC-INT-023 | Medium until revoked |
| TM-144 | E | A key reads or changes more than intended | Ceiling ⊆ creator's delegable permissions; visibility `NONE` by default; the same owner rules apply | AC-INT-024 | Low |
| TM-145 | D | A key floods the API | Per-key and per-address limits (B6) | AC-INT-025 | Low |
| TM-146 | I | A member sees another member's personal mailbox connection | Personal connections listed to their owner and to Owners and Admins only | AC-INT-027 | Low |

### UI and UX

Mockup: the **API keys** page [settings-api-keys.html](../../../design/mockups/settings-api-keys.html): list with name, prefix, permissions, expiry, last used and Revoke; a creation dialog (name, what it may do, whether it may read records, expiry) and a one-time secret dialog like the webhook's.

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-INT-010 | Integration | API keys: creation rules, one-time secret, hash storage, expiry, revocation, limits, audit |
| TC-INT-011 | Contract | Public API v1: operations against the bundle, idempotency, pagination, rate limits, cookie and CORS refusal, visibility `NONE`, compatibility check against the published bundle |
| TC-INT-012 | Integration | Personal mailbox connections: who may create, see and disconnect them; deactivation |

Criteria: AC-INT-022 to AC-INT-027 in [acceptance criteria](acceptance-criteria.md#s8b-extensions-proposed-d134).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M18-C01 (with Conversations) | Personal connections | AC-INT-027 | M17 done |
| M19-C01 | API keys, principal resolution, API keys page | AC-INT-022–024 | M18 done |
| M19-C02 | Public API v1 bundle and endpoints | AC-INT-025–026 | M19-C01 |

## Expansion: outbound webhooks, proposed (D146)

Status: **Proposed 2026-12-21 (D146, expansion batch D138). Accepted 2026-12-21 (D150).** With the public API (S8b) this is how third-party apps such as Zapier or Make connect. No app marketplace.

### In plain terms

An Admin gives Folio a web address and picks events ("lead created", "deal won"). When one happens, Folio sends a signed message to that address. If the address is down, Folio retries for a day, then pauses the webhook and tells the Admin.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-INT-014 | Owners and Admins create webhook subscriptions: an HTTPS URL, a list of events from a closed list, and a secret shown once | M30 |
| REQ-INT-015 | Each event is delivered as a signed POST, retried with backoff, in order per record, and logged | M30 |
| REQ-INT-016 | A subscription that keeps failing is paused and the Admins are notified; it can be tested and resumed | M30 |

### Rules

| ID | Rule |
|---|---|
| BR-INT-019 | **Events** (closed list, each a catalogue event with Integrations as consumer): `lead.created`, `lead.converted`, `contact.created`, `deal.created`, `deal.stage-changed`, `deal.won`, `deal.lost`, `ticket.created`, `meeting.booked`, `invoice.paid`. Payload: event ID, type, time, and the record in its public API v1 shape, read when delivering with a read-only delegated principal of workspace visibility |
| BR-INT-020 | **Signature**: header `Folio-Signature: t=<unix>,v1=<HMAC-SHA256(secret, t + "." + body)>`; receivers should reject over 5 minutes old |
| BR-INT-021 | **Delivery** through safe HTTP (B4: no private addresses, 10 s timeout, no redirects); 2xx is success; retries at 1 min, 5 min, 30 min, 2 h, 6 h, 12 h; after 24 h of failure or 50 failures in a row the subscription is `PAUSED`. Delivery log kept 30 days (proposed) |
| BR-INT-022 | **Limits**: `api_keys` entitlement also caps subscriptions (proposed 10 per workspace) |

### Database

`webhook_subscriptions` (`id`, `workspace_id`, `url`, `events` text[], the sealed secret (`key_version`, `wrapped_key`, `nonce`, `ciphertext`), `status`, `failure_count`, `paused_at`, `last_attempt_at`, `last_status_code`, `last_error_code`, `created_by_membership_id`, `version`), `webhook_deliveries` (`subscription_id`, `event_id`, `event`, `record_type`, `record_id`, `occurred_at`, `attempt`, `retry`, `failing_since`, `status`, `status_code`, `error_code`, `duration_ms`, `next_attempt_at`, `attempted_at`, `delivered_at`). One row per attempt; the next attempt of an event is its one `PENDING` row.

### Rules settled while building

| Topic | Rule |
|---|---|
| Events offered | A server offers the events whose module it has (`availableEvents`); any other is 400. `invoice.paid` waits for its module. Events are registered through `WebhookSources` |
| Message | `{"id", "type", "occurredAt", "data"}`. `id` is the event's, the same at every attempt: delivery is at least once, and a receiver drops repeats by it. `data` is the record as it is when sent, or `null` when it is gone. Deals have no public v1 shape yet; the webhook's is `publicDeal`; the same holds for tickets (`publicTicket`) and meetings (`publicMeeting`, without the notes, which hold what a visitor wrote) |
| Start | A webhook gets events that happen after it was created |
| Order | An event waits for earlier undelivered events of its record, also those still in the outbox. An outbox event that gave up, or is over a day old, is not waited for |
| Last retry | After the 12 h retry the next one is at 24 h from the first failure; if it fails, the webhook pauses |
| Pause and resume | Events keep collecting while paused. Resume makes all of them due at once with a fresh day of retries. What is over 30 days old is purged undelivered |
| Not an attempt | A `Retry-After` (429, 503) or an open circuit moves the event's time; it does not count as another failure |
| Test | `webhook.test` works on a paused webhook, is logged and counts for nothing; 10 in 10 minutes for each member |
| Secret | `whsec_` and 256 random bits, once in the creation answer; the HMAC key is that text. No rotation: delete and create again |
| Fair share | Webhooks use at most 3 of a worker's 5 job slots, and one workspace 2 of them, so that slow receivers delay neither reminders nor other workspaces |
| Address | HTTPS, a domain name, the standard port, no user name or fragment. Audit log, notifications and server log show the host only, because the path often gives access |
| Limit | The plan's `api_keys` number, counted for webhooks apart from keys; 10 without a plan (409 `WEBHOOK_LIMIT`) |
| Held workspace | Nothing is sent while the workspace is suspended, locked or without the API module; it waits. Delete works while locked |
| Notification | `integrations.webhook-paused` → `INTEGRATION_ATTENTION` with subject `webhook`, to everyone with `integrations.manage` |

### API

`listWebhooks`, `createWebhook`, `updateWebhook`, `deleteWebhook`, `testWebhook`, `resumeWebhook`, `listWebhookAttempts` under `/{workspaceId}/webhooks…` (`integrations.manage`).

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-186 | I | Webhook URL points at internal services (SSRF) | B4 safe HTTP: HTTPS only, private ranges blocked after DNS resolution, no redirects | AC-INT-029 | Low |
| TM-187 | S | Receivers accept forged Folio messages | HMAC signature with timestamp | AC-INT-030 | Low |
| TM-188 | I | Webhooks leak data beyond the workspace's choices | Closed event list; Owner or Admin only; audited | AC-INT-028 | Low |

### UI

Mockup: [settings-webhooks.html](../../../design/mockups/settings-webhooks.html).

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-INT-013 | Integration | Subscriptions, validation, SSRF blocks, signing, ordering, retries, pause, resume, test |
| TC-INT-014 | Browser | Webhooks settings and delivery log; 390 and 1440 px; keyboard |

Criteria: AC-INT-028 to AC-INT-033 in [acceptance criteria](acceptance-criteria.md#expansion-outbound-webhooks-proposed-d146).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M30-C02 | Outbound webhooks: subscriptions, delivery, retries, pause; settings page | AC-INT-028–033 | M30-C01 |
