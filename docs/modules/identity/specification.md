# MOD-IDN Identity: specification (retrospective)

Status: Approved 2026-12-04 (D30). Documents behaviour built and tested in M02 at commit `e34a46c`; changes nothing that is built. Planned additions are marked. Gaps I-4 and I-5 marked fixed by D46 (2026-12-05).
Purpose: the single statement of what Identity does, so later modules and the Tenancy pipeline can rely on it.
Depends on: [module index](../README.md) (template), [requirements](../../requirements.md) R01, [API contracts](../../api-contracts.md#implemented-identity-behavior), [security](../../security.md#identity-and-access), decisions D04, D11, D22, D23, D26, D27.
Authoritative for: Identity requirements (`REQ-IDN-*`), rules (`BR-IDN-*`) and acceptance criteria (`AC-IDN-*`). The wire contract is the YAML in `docs/openapi/modules/auth/`.

## In plain terms

Identity lets a person create one Folio account, prove their email, sign in and out safely and recover a forgotten password. It knows nothing about workspaces. M02 built and tested all of it locally. Three things remain: hand the rest of the API a reliable "who is this?" answer (M03), move its emails onto the reliable delivery path (M07), and fix four security gaps found while writing this (section I).

## A. Overview

| | |
|---|---|
| Module | MOD-IDN, code in `apps/api/src/auth`, web in `apps/web/features/auth` and the auth pages |
| Purpose | Global user identity, credentials and sessions |
| Boundary | Owns users and their secrets. Does not know workspaces, roles or memberships |
| Release | MVP, CAP-001. Built in M02 |
| Actors | Visitor, user (all personas) |
| In scope | Registration, email verification, sign-in, session refresh and rotation, sign-out, current identity, password recovery, CSRF tokens, auth rate limits; planned: request authentication for the pipeline (D27), user lookup for Tenancy, event-based email at M07 (D26) |
| Out of scope | Profile editing, email change, password change while signed in, account deletion (`[OPEN]`, domain model §8), SSO (CAP-122), API keys (CAP-062) |
| Depends on | PLT (database, Redis, mail delivery) |
| Owned data | `users`, `auth_sessions`, `password_reset_tokens`, `email_verification_tokens`, `user_security_events`, `user_mfa`, `mfa_recovery_codes`, `mfa_challenges` |

## B. Functional requirements

All have parent R01. Priority: Must.

| ID | Requirement | Status |
|---|---|---|
| REQ-IDN-001 | Register with name, email and password; send a verification link; a pending registration with matching credentials can request another link | Built |
| REQ-IDN-002 | Verify an email with a single-use, 24-hour link; no session is created | Built |
| REQ-IDN-003 | Sign in a verified user with email and password; issue access and refresh cookies | Built |
| REQ-IDN-004 | Refresh rotates the refresh token; reuse of a rotated token revokes the whole session family | Built |
| REQ-IDN-005 | Sign out revokes the session family | Built |
| REQ-IDN-006 | Return the current identity (id, email, name) for a valid access token | Built |
| REQ-IDN-007 | Request a password reset; the response is identical whether or not the address exists | Built |
| REQ-IDN-008 | Reset the password with a single-use, 30-minute link; revoke every session; no new session | Built |
| REQ-IDN-009 | Issue a CSRF token; every unsafe auth request needs the token, the matching cookie and the configured Origin | Built |
| REQ-IDN-010 | Rate-limit auth operations; fail closed when Redis is unavailable | Built |
| REQ-IDN-011 | Offer `authenticate(accessToken)` to the request pipeline, returning a user ID or failing (D27) | Planned M03-C03 |
| REQ-IDN-012 | Offer `findUserByEmail` and `describeUsers(ids)` to Tenancy | Planned M03-C04 |
| REQ-IDN-018 | Let a visitor look around a shared, read-only demo account in one click (D238) | Built M10-C05 |
| REQ-IDN-013 | Send verification and reset email through events, minting the secret at send time (D26) | Built M07-C03 (D88) |

## C. User stories

| ID | Story | REQs |
|---|---|---|
| US-IDN-001 | As a visitor, I want to create an account with my work email, so that I can start or join a workspace | 001, 002 |
| US-IDN-002 | As a user, I want to sign in and stay signed in across tabs, so that I am not interrupted while working | 003, 004, 006 |
| US-IDN-003 | As a user, I want to sign out, so that nobody else can use my session on a shared computer | 005 |
| US-IDN-004 | As a user who forgot my password, I want to reset it by email, so that I regain access and any stolen session stops working | 007, 008 |

Permissions: none; these are pre-workspace actions. Flows are in [WF-01](../../workflows/workspace-lifecycle.md#wf-01--registration-and-workspace-onboarding).

## D. Acceptance criteria (inline, retrospective)

Each maps to existing automated coverage in `apps/api/tests/` (TC IDs assigned here for traceability).

| ID | Criterion | Test |
|---|---|---|
| AC-IDN-001 | Given valid input, registering returns 201 `verification_required` and one link reaches the mail catcher | TC-IDN-001 (registration suite) |
| AC-IDN-002 | Given a name over 200 code points, an email over 254 bytes, or a password under 12 or over 128 code points, registration fails with 400 | TC-IDN-002 (shared boundaries, password bounds) |
| AC-IDN-003 | Given an expired, consumed or unknown verification link, verification fails with 400 | TC-IDN-003 |
| AC-IDN-004 | Given an unverified user, sign-in fails with the same 401 as a wrong password | TC-IDN-004 (session contract) |
| AC-IDN-005 | Given a rotated refresh token reused, the request fails and every session in its family is revoked | TC-IDN-005 (rotation and replay) |
| AC-IDN-006 | Given an unknown email, forgot-password returns the same 202 as a known one | TC-IDN-006 (recovery contracts) |
| AC-IDN-007 | Given a completed reset, the old reset link and every earlier session are rejected | TC-IDN-007 (recovery replay) |
| AC-IDN-008 | Given a missing or wrong CSRF token or Origin, any unsafe auth request fails with 403 | TC-IDN-008 |
| AC-IDN-009 | Given the limit is exceeded, the request fails with 429 and `Retry-After`; given Redis is down, rate-limited routes return 503 | TC-IDN-009 |
| AC-IDN-010 | Given the browser flows at 375, 768, 1024 and 1440 px, registration, sign-in and recovery complete with visible focus and errors | TC-IDN-010 (browser) |

Planned criteria for REQ-IDN-011 to 013 are written in the chores that build them.

## E. Business rules

| ID | Rule |
|---|---|
| BR-IDN-001 | A user's normalized email (trimmed, lowercase, at most 254 bytes) is unique across Folio |
| BR-IDN-002 | Verification, reset and refresh secrets are 32 random bytes, stored only as SHA-256 digests, single-use and expiring |
| BR-IDN-003 | A password reset revokes every session of the user |
| BR-IDN-004 | Passwords are 12–128 Unicode code points, never trimmed or truncated, hashed with Argon2id (64 MiB) |
| BR-IDN-005 | Only verified users can sign in. Access tokens last 15 minutes; a session family lasts at most 30 days from sign-in |
| BR-IDN-006 | Recovery responses never reveal whether an address has an account |
| BR-IDN-012 | **Demo account** (off unless `DEMO_VISITOR_EMAIL` is set): anyone enters it without a password, for at most 1 day. The server refuses each of its changes with 403 `DEMO_READ_ONLY`, on every route. It has no password sign-in, no lock and no recovery mail. Request limits count per address, not per account |

Locked and disabled accounts, and what operators may do to them: [BR-OPS-017 and 018](../operator-console/specification.md) (D211). Both get the same 401 as a wrong password. Operators also set the smallest password length (never under 12), how long a session lasts, after how many wrong passwords an account locks, who can register and which email domains cannot ([BR-OPS-042](../operator-console/specification.md)).

## F. Database design (as built)

Schema: `packages/database/src/schema/auth.ts`; migrations `0000_auth_identity.sql`, `0001_short_vanisher.sql`. Global tables: no `workspace_id`, no RLS.

| Table | Key columns | Notable constraints |
|---|---|---|
| `users` | `normalized_email` unique, `name`, `password_hash`, `verified_at`, `disabled_at` with `disabled_reason`, `failed_count`, `locked_at`, `last_active_at` | Canonical email check, name bounds, Argon2id encoding check; time and reason of disabling together |
| `auth_sessions` | `user_id`, `family_id`, `access_hash` unique, `refresh_hash` unique, `expires_at`, `revoked_at`, `replaced_by`, `ip`, `user_agent` | Replacement stays in the same family; one predecessor; digest format checks |
| `password_reset_tokens`, `email_verification_tokens` | `user_id`, `token_hash` unique, `expires_at`, `consumed_at` | Consumption before expiry; digest format |

`user_security_events` (`user_id`, `kind`, `ip`, `device`, `occurred_at`) records sign-ins, failures, locks, resets and what operators did. Rows can only be added.

Concurrency: row locks on the user (`FOR NO KEY UPDATE` or `FOR UPDATE`) and a per-family advisory lock serialize refresh, logout and reset. Retention: expired, revoked and consumed rows are removed after 30 days by the daily purge (Platform §9, D35).

## G. API design (as built)

Canonical contract: `docs/openapi/modules/auth/paths.yaml`. All under `/api/v1/auth`, `Cache-Control: no-store`, JSON only, no query parameters.

| Operation ID | Method and path | Success | Errors |
|---|---|---|---|
| `getRegistrationCsrf` | GET `/csrf` | 200 token + cookie | 503 |
| `getPlatformInfo` | GET `/api/v1/platform` | 200 name, look and registration rules, public | 400 |
| `register` | POST `/register` | 201 | 400, 403 (also `REGISTRATION_CLOSED`), 409 `REGISTRATION_CONFLICT`, 413, 429, 503 |
| `verifyEmail` | POST `/verify` | 200 | 400 `INVALID_VERIFICATION`, 403, 429, 503 |
| `login` | POST `/login` | 200 identity + cookies | 400, 401, 403, 429, 503 |
| `refresh` | POST `/refresh` | 200 identity + rotated cookies | 401, 403, 429, 503 |
| `logout` | POST `/logout` | 204 | 401, 403, 429, 503 |
| `getCurrentIdentity` | GET `/me` | 200 identity | 401, 429, 503 |
| `forgotPassword` | POST `/forgot-password` | 202 empty | 400, 403, 429, 503 |
| `resetPassword` | POST `/reset-password` | 204 | 400 `INVALID_RESET`, 403, 429, 503 |

Rate limits as built (fixed windows in Redis): sign-in 10 per 15 minutes per peer address and per account; registration, verification, refresh and sign-out 20 per 15 minutes per peer address; recovery 5 per hour per peer address and per account; current identity 120 per minute per session.

## H. Cross-module contracts

| Direction | Contract | Status |
|---|---|---|
| Offered to the pipeline | `authenticate(accessToken) → userId` (REQ-IDN-011) | Planned M03 |
| Offered to TEN | `findUserByEmail(email) → userId?`, `describeUsers(ids) → {id, name, email}[]` (REQ-IDN-012) | Planned M03 |
| Offered to PLT | `purgeExpired(limit)` for sessions and tokens, registered with the daily purge (Platform §9; V-03, D40, D90) | Built |
| Uses PLT | Shared pool and unit of work (D22); mail adapter; from M07, outbox events `identity.verification-requested.v1` and `identity.password-reset-requested.v1` ([event catalog](../../architecture/event-catalog.md)) | Pool refactor M03-C02 |
| Prohibited | Other modules never read Identity tables or session cookies; they receive a user ID from the pipeline | — |

## I. Authorization and security

Built controls: Argon2id, generic credential errors, dummy-hash timing for unknown accounts, hashed single-use secrets, refresh-family replay revocation, revoke-all on reset, CSRF token plus Origin, `SameSite` cookies (`__Host-` prefix on HTTPS), fail-closed rate limits, sign-up and recovery refused in production until an email provider is configured (D11, D88).

**Gaps found while writing this specification** (none blocks M03 except where noted):

| # | Gap | Risk | Proposed handling |
|---|---|---|---|
| I-1 | Registration returns 409 for an address that already has a verified account, so it reveals that the address is registered. Security standards ask for generic auth errors | Account enumeration, limited by 20 attempts per 15 minutes per address | Decide before production: either accept and document, or always answer 201 and email the existing owner instead. Owner decision |
| I-2 | No check against known compromised passwords, which [security](../../security.md#identity-and-access) asks for "where a privacy-preserving check is available" | Weak passwords accepted | Decide before production whether to add a k-anonymity range check (an external call and dependency) or document the omission |
| I-3 | Rate limits key on the socket address (finding F18) | Behind the proxy, all users share limits | **Fixed in M03-C05** (D23, D48): limits key on `req.ip`, which Express derives from `X-Forwarded-For` only when the peer is in `TRUSTED_PROXIES` |
| I-4 | `Retry-After` always states the full window, not the time remaining | Clients wait longer than needed | **Fixed in M03-C02** (D46): Identity uses the Platform limiter; `Retry-After` is the remaining window |
| I-5 | Each provider opens its own database pool (F17) | Connection growth | **Fixed in M03-C02** (D22, D46): one shared pool per process |

## J. UI and UX (as built)

Pages: `/`, `/register`, `/verify`, `/login`, `/forgot-password`, `/reset-password`, using the shared auth layout and `FormField` ([UI/UX §7](../../ui-ux.md#7-authentication-experience)). Verified in Chromium at 375, 768, 1024 and 1440 px. Not verified: other browsers and screen readers ([progress](../../progress.md#known-limitations-today)).

## K. Non-functional

Argon2id at 64 MiB costs noticeable CPU per sign-in; sign-in latency is not measured. Proposed target: sign-in p95 under 1 s on the production server under the documented load (to be measured in M09).

## L. Testing

Existing: `apps/api/tests/{password,registration,health}.test.mjs` with helpers `sessions.mjs`, `recovery.mjs`, `auth-layout.mjs`, `auth-contract.mjs`; database `packages/database/tests/`. Finding F24 (one entry file hides later failures) is addressed when tenant suites are added in M03.

## M. Implementation plan (remaining)

| Chore | Identity work |
|---|---|
| M03-C02 | Move to the shared pool and unit of work (D22) |
| M03-C03 | `authenticate` capability for the request pipeline (D27) |
| M03-C04 | `findUserByEmail`, `describeUsers` for invitations and member lists |
| M07-C03 | Event-based verification and reset delivery (D26); enable production registration and recovery |
| Before deployment | D23 trusted proxies; decisions on I-1 and I-2 |

## N. Readiness

- [x] Built behaviour documented and covered by tests
- [ ] D04 and D11 accepted (both Proposed)
- [ ] D22 accepted (blocks M03-C02 changes) and D23 accepted (blocks deployment)
- [ ] Owner decisions on I-1 (registration enumeration) and I-2 (compromised-password check), before production
- [ ] Account deletion and email change scoped (`[OPEN]`, legal review)

## Expansion: multi-factor authentication, proposed (D139)

Status: **Proposed 2026-12-21 (D139, expansion batch D138). Accepted 2026-12-21 (D150).** Built in M23-C01 and, for the workspace policy (REQ-IDN-017, BR-IDN-011), M23-C02. Unit tests only so far; TC-IDN-012 and 013 are still to be written.

### In plain terms

A user turns on two-step sign-in with an authenticator app (Google Authenticator, 1Password, Authy). After the password, Folio asks for the 6-digit code. Ten one-time recovery codes cover a lost phone. A workspace Owner can require it: members without it must set it up before they can open that workspace.

### Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-IDN-014 | A user turns on MFA with a TOTP authenticator, confirming one code, and receives 10 single-use recovery codes | M23 |
| REQ-IDN-015 | With MFA on, sign-in needs the password and then a valid code or recovery code before a session is issued | M23 |
| REQ-IDN-016 | A user turns MFA off or creates new recovery codes only after entering a current code; every session but the current one is then revoked | M23 |
| REQ-IDN-017 | A workspace Owner requires MFA; members without it are sent to set it up before any request to that workspace succeeds | M23 |

### Rules

| ID | Rule |
|---|---|
| BR-IDN-007 | **TOTP** per RFC 6238: SHA-1, 6 digits, 30-second step, ±1 step accepted; a code is refused if used before (replay). Secret 160 bits, encrypted with the vault key (B5) |
| BR-IDN-008 | **Challenge**: after a correct password the API returns `MFA_REQUIRED` and a challenge token (random, hashed, 5 minutes, 5 attempts). No session cookie exists until the code is accepted |
| BR-IDN-009 | **Recovery codes**: 10, each 10 characters, stored hashed, single use; using one notifies the user by email |
| BR-IDN-010 | **Lost access** (no device, no codes): not self-service. Operator recovery after identity checks is `[OPEN]` (operator console, CAP-037) |
| BR-IDN-011 | **Workspace policy** lives in Tenancy (`require_mfa`, Owner only); the pipeline returns 403 `MFA_SETUP_REQUIRED` for members without MFA; turning it on never locks out the Owner who set it (they must have MFA first) |

**Details fixed while building.**

- A wrong code also counts as a failed sign-in, so eight failures in a row, passwords and codes together, lock the account (BR-OPS-017).
- "A current code" is a code of the authenticator app. A recovery code signs in, but does not turn two-step sign-in off or make new codes. So somebody who lost the phone keeps access only as long as recovery codes last; whether a recovery code should be enough is `[OPEN]`.
- Recovery codes use letters and digits that are not mistaken for one another (no 0, 1, i, l, o). They are stored as an Argon2id digest with the account as salt, because 50 bits are too few for a fast hash. Case, spaces and hyphens do not matter.
- A password reset ends sign-ins that wait for a code. It does not turn two-step sign-in off.
- The demo account (BR-IDN-012) is refused every change here with 403 `DEMO_READ_ONLY`, and its own entry never asks for a code.
- Set-up, confirm, disable and new codes check, after locking the account, that the caller's session is still open. One that a password reset or an operator just ended gets 401 and changes nothing.
- Turning it on asks for no password and ends no other session. `[OPEN]`: whether it should.

**The workspace policy as built.**

- The check is part of `resolveActor`, so it runs on every request, again inside each command, and for the live signal stream. `cancelErasure`, which has no pipeline, checks it itself. No route is excepted. It comes after the membership (a stranger still gets 404) and before the suspension.
- It applies to people signing in. API keys, integrations, automations and background jobs go on, also those a blocked member made.
- Turning it on needs the Owner's own two-step sign-in: else 409 `OWNER_MFA_NEEDED`. An Owner who turns their own off later is asked to set it up again, like any member.
- **Demo account.** It can never have two-step sign-in. So the policy can't be turned on while it is a member (409 `DEMO_MEMBER`), and the demo set-up command refuses a workspace that has the policy. There is no exception in the check itself. `[OPEN]`: whether an Owner should be able to require it and leave the demo account out.
- Accepting an invitation needs no two-step sign-in; opening the workspace afterwards does.
- Members are not told by email when it is turned on. `[OPEN]`: whether they should be, or get some days' notice.

Rate limits: challenge attempts share the sign-in limiter. The signed-in commands have one of their own, 10 per account per 15 minutes. Audited (Tenancy audit for the policy): `workspace.mfa-required-changed`. Identity logs `MFA_ENABLED`, `MFA_DISABLED`, `MFA_RECOVERY_USED` and `MFA_CODES_REPLACED` in its security log.

### Database

Migration `0102_two_step_sign_in.sql`; global tables like the others here. `user_mfa` (`user_id` PK, the sealed key in `secret_key_version`, `secret_wrapped_key`, `secret_nonce` and `secret_ciphertext`, `enabled_at`, `last_step`), `mfa_recovery_codes` (`user_id`, `code_hash`, `used_at`), `mfa_challenges` (`token_hash` PK, `user_id`, `expires_at`, `attempts`). The daily purge removes challenges 30 days after they expired, and the vault's rotation re-wraps the keys. Migration `0103_require_two_step_sign_in.sql`: Tenancy's `workspaces.require_mfa boolean default false`.

### API

| Operation ID | Method and path | Notes |
|---|---|---|
| `login` | POST `/auth/login` | With two-step sign-in on: 202 `{status: "MFA_REQUIRED", challengeToken, expiresAt}` and no cookie |
| `getMfaStatus` | GET `/auth/mfa` | On or off, since when, recovery codes left |
| `startMfaSetup` | POST `/auth/mfa/setup` | Returns secret and `otpauth://` URI for a QR code |
| `confirmMfaSetup` | POST `/auth/mfa/confirm` | `{code}` → recovery codes, shown once. Wrong code: 403 `INVALID_CODE` |
| `verifyMfaChallenge` | POST `/auth/mfa/challenge` | `{challengeToken, code or recoveryCode}` → session cookies. Wrong code: 401 `INVALID_CODE` with `attemptsLeft`; unknown, expired or used up: 401 `MFA_CHALLENGE_OVER` |
| `disableMfa`, `regenerateRecoveryCodes` | POST `/auth/mfa/disable`, `/auth/mfa/recovery-codes` | Need a current code, else 403 `INVALID_CODE` |
| `getWorkspaceMfaPolicy` | GET `/{workspaceId}/settings` | Owner. On or off, whether the caller has it, and up to 20 names of members without it |
| `setWorkspaceMfaPolicy` | PATCH `/{workspaceId}/settings` `{requireMfa}` | Owner. 409 `OWNER_MFA_NEEDED` or `DEMO_MEMBER` |

### Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-160 | S | Stolen password signs in | Second factor before any session | AC-IDN-012 | Low |
| TM-161 | S | Code guessed by brute force | 5 attempts per challenge, sign-in limiter | AC-IDN-013 | Low |
| TM-162 | S | Code replayed within its window | Last accepted step stored | AC-IDN-014 | Low |
| TM-163 | I | MFA secrets leak from a database copy | Encrypted with the vault key | AC-IDN-011 | Low |

### UI

Mockup: [account-security.html](../../../design/mockups/account-security.html) (set up with QR, recovery codes, sign-in code step, workspace policy). Built at `/w/{workspaceId}/security` (user menu → Security) and as the second step of `/login`. The policy is under Settings → General, for Owners. A member it blocks gets the set-up in place of the whole workspace. `/workspaces/security` is the same page without a workspace, for an Owner who has to set it up before cancelling an erasure.

### Tests

| ID | Level | Covers |
|---|---|---|
| TC-IDN-011 | Unit | TOTP against RFC 6238 vectors, window, replay, recovery code hashing |
| TC-IDN-012 | Integration | Setup, challenge, disable, regenerate, limits, session revocation, workspace policy |
| TC-IDN-013 | Browser | Setup with QR, code step, recovery codes, policy prompt; 390 and 1440 px; keyboard |

| TC-IDN-014 | Integration | Demo account: off, entry, reads, every documented change refused, limits, set-up command |
| TC-IDN-015 | Browser | Demo from the home and sign-in pages, banner, leaving for an own account; 390 and 1440 px; keyboard |

Criteria: AC-IDN-011 to AC-IDN-018 in [acceptance criteria](acceptance-criteria.md#expansion-multi-factor-authentication-proposed-d139).

### Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M23-C01 | TOTP setup, challenge, recovery codes, disable; screens | AC-IDN-011–016 | M22 done |
| M23-C02 | Workspace MFA policy and setup prompt | AC-IDN-017–018 | M23-C01 |
