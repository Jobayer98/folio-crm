# API contracts

Status: Proposed conventions. Implemented operations: health, identity, Tenancy (workspaces, members, invitations, teams) and, from M04-C01, companies. The canonical contract is [openapi/openapi.yaml](openapi/openapi.yaml).

## In plain terms

- The web app talks to the API over JSON at `/api/v1`. Workspace data lives under `/api/v1/workspaces/{workspaceId}/…`.
- Every endpoint is **written down first** as an OpenAPI contract, then built. The web app's types are generated from that contract, so the two cannot drift apart. CI blocks undocumented endpoints and unapproved breaking changes (D13).
- Every response has the same shape, and every error carries a code and a request ID that support can trace.
- Interactive API docs (Swagger) are available only in development. They are switched off in production.

## What exists today

| Area | Operation | What it does | Milestone |
|---|---|---|---|
| Health | `GET /health/live` | Is the API process running? | M01 |
| Health | `GET /health/ready` | Can the API reach PostgreSQL and Redis? | M01 |
| Identity | `GET /auth/csrf` | Issues the anti-forgery token needed by every form | M02 |
| Identity | `POST /auth/register` | Creates an unverified account and emails a link | M02 |
| Identity | `POST /auth/verify` | Confirms the email link | M02 |
| Identity | `POST /auth/login` | Signs in and sets session cookies | M02 |
| Identity | `POST /auth/demo` | Signs in to the shared read-only demo, when the server has one; its changes answer 403 `DEMO_READ_ONLY` | M10 |
| Identity | `POST /auth/refresh` | Renews the session | M02 |
| Identity | `POST /auth/logout` | Signs out | M02 |
| Identity | `GET /auth/me` | Returns the signed-in account | M02 |
| Identity | `POST /auth/forgot-password` | Emails a reset link. Always answers the same, so attackers can't probe which emails exist | M02 |
| Identity | `POST /auth/reset-password` | Sets a new password and signs out every session | M02 |
| Identity | `GET /auth/mfa`, `POST /auth/mfa/setup`, `/confirm`, `/challenge`, `/disable`, `/recovery-codes` | Two-step sign-in. With it on, `POST /auth/login` answers 202 with a challenge and no session | M23 |
| Tenancy | `GET /workspaces/{workspaceId}/settings`, `PATCH` | Whether every member needs two-step sign-in (Owner). While it is on, a member without it gets 403 `MFA_SETUP_REQUIRED` from every route of the workspace | M23 |
| Customers | `GET /workspaces/{id}/companies` and `POST` | Lists visible companies (filters, sort, numbered or cursor pages, total of visible matches, D57); creates one | M04 |
| Customers | `GET`, `PATCH`, `DELETE /workspaces/{id}/companies/{companyId}` | Reads, edits or reassigns, archives (expectedVersion as query, D54) | M04 |
| Customers | `POST /workspaces/{id}/companies/{companyId}/restore` | Restores an archived company | M04 |

The full request and response schemas are in the contract.

## Planned routes

Every planned operation is fixed in its module specification's section G, with operation ID, path, permission, request, response and errors. That is the single source; this document keeps only the shared conventions below (D40, V-20).

| Module | Operations | Milestone |
|---|---|---|
| Tenancy (workspaces, members, invitations, teams, erasure) | [Tenancy §G](modules/tenancy/specification.md#g-api-design) | M03; erasure before real customers |
| Audit | [Audit §G](modules/audit/specification.md#g-api-design-m09-c01) | M09 |
| Customers (companies, contacts) | [Customers §G](modules/customers/specification.md#g-api-design) | M04 |
| Leads (including conversion) | [Leads §G](modules/leads/specification.md#g-api-design) | M04–M05 |
| Sales (pipelines, stages, deals, board) | [Sales §G](modules/sales/specification.md#g-api-design) | M05 |
| Engagement (activities, timeline, tasks, reminders) | [Engagement §G](modules/engagement/specification.md#g-api-design) | M06 |
| Analytics (metadata, queries, search, reports) | [Analytics §G](modules/analytics/specification.md#g-api-design) | M08 |

## Conventions

**Format.** JSON with camelCase fields. IDs are UUID strings. Timestamps are ISO UTC; dates are `YYYY-MM-DD`; money is a decimal string. Inputs are strict allowlists, and unknown fields on mutations are rejected.

**Responses.**
- Single: `{data: {...}}`. List: `{data: [...], nextCursor: string | null}`.
- Error: `{error: {code, message, details?, requestId}}`. SQL errors are never exposed.

| Status | Meaning |
|---|---|
| 200 / 201 / 204 | Read, update or command / created / no body (logout, archive) |
| 400 | Invalid input |
| 401 | Not signed in |
| 402 | The plan does not allow it: `WORKSPACE_LOCKED` (read-only until paid), `SEAT_LIMIT`, `PLAN_LIMIT`, `MODULE_NOT_INCLUDED` (also on reads) |
| 403 | Signed in but not allowed |
| 404 | Missing, or not visible to you (hidden records look missing). Also a module or feature that is not released |
| 409 | Stale version, duplicate, idempotency conflict, or a change the record's current state does not allow |
| 429 | Rate limited (with `Retry-After`) |
| 503 | A dependency is unavailable, such as the database or the payment provider (`PAYMENT_PROVIDER_UNAVAILABLE`) |

**Sessions.** Same-origin HttpOnly cookies, `Secure` in production, `SameSite=Lax`. Access token 15 minutes; refresh token 30 days absolute, rotating, opaque and stored hashed. Unsafe requests need a CSRF token and a matching `Origin`; plain HTTP is allowed only locally. The client serializes refresh. A replayed refresh token revokes its whole session family. No tokens in localStorage. Token lifetimes: verification 24 h, reset 30 min, invitation 7 days.

**Field limits.** Defaults are name/title 200, notes 5000, email 254, and page size 25 (max 100). Exact limits are recorded in YAML before each endpoint is implemented; see [validation-standards.md](validation-standards.md).

**Breaking changes.** None without a decision record. Compatible additions stay under `/api/v1`.

## Engineering detail

### Lead conversion (M05)
The `Idempotency-Key` header is required. Body: `{contact: {mode: create|reuse, id?, fields?}, company: {mode: none|create|reuse, id?, fields?}, deal?: {title, amount, pipelineId, stageId}}`. Returns leadId, contactId, companyId and dealId. The same actor, key and fingerprint returns the stored result after authorization; a different fingerprint gets 409. A converted lead with a different request gets 409. Reuse never overwrites.

### Deal movement (M05)
Move body `{targetStageId, expectedVersion, beforeDealId?, afterDealId?, lostReason?}`; a WON/LOST target closes the deal. Reopen body `{targetStageId, expectedVersion}` requires an OPEN target. Reorder within a stage uses neighbors, and stale neighbors conflict. The server computes `sort_order`.

### Filters and search (M08)
Body `{filter: {op: and|or, children: [...]}, sort: [{field, direction}], limit, cursor}`; a leaf is `{field, operator, value}`. Operators are allowlisted per entity: `eq`, `in`, `contains` (text), `gte`/`lte` (dates and numbers), `isNull` (nullable fields). Limits: depth 3, 20 leaves, 100 `in` values, 2 sort fields, default 25 and max 100 rows. An ID tie-breaker is appended, null ordering is explicit, and the cursor is bound to workspace, filter and sort and validated. The mandatory scope is ANDed outside the user's tree. Search: max 100 characters, 10 results per entity, no unauthorized counts. The field metadata endpoint follows [metadata-driven-design.md](metadata-driven-design.md).

### Implemented identity behavior
- `GET /auth/csrf` returns an HttpOnly cookie plus JSON `data.token`. POSTs send the cookie, a matching `X-CSRF-Token`, the exact configured `Origin` and a JSON body. Responses use `Cache-Control: no-store`.
- **Register** accepts only `name`, `email` and `password`. It trims the name, trims and lowercases the email, and hashes the exact password. It returns 201 `verification_required`. Matching credentials on a pending registration can request another link; other duplicates get 409. A 503 after a delivery failure can be retried with the original credentials.
- **Verify** accepts only `token` (a 32-byte secret carried in the URL fragment and submitted after confirmation). It returns 200 `verified`. Expired, consumed or unknown tokens get 400. Consumption and verification happen in one transaction. No session is created.
- **Forgot password** returns an empty 202 for every address. Only verified users get a 30-minute single-use link, stored as a SHA-256 digest. Delivery happens after commit and does not affect the response.
- **Reset password** needs the token, a valid new password, Origin and CSRF. One transaction consumes the token (and any sibling tokens), updates the password and revokes every session. It returns 204 with no new session.
- **Rate limits (local defaults):** register and verify allow 20 attempts per operation per peer address per 15 minutes. Forgot and reset allow 5 per hour per IP and per account. If Redis is down, these routes return 503 (fail closed). Failed Origin or CSRF checks return 403.
- **Health:** both probes accept no query parameters (otherwise 400 `INVALID_INPUT`). Readiness runs a read-only PostgreSQL probe and an authenticated Redis PING, returning 503 `UNAVAILABLE` on failure.

### Authoring rules
OpenAPI 3.0.3. Full versioned paths live in the root, including the workspace parameter. Module Path Items are referenced by relative file and JSON Pointer (escape `/` as `~1`). Operation IDs are stable lowerCamelCase; tags are module names; component schemas are PascalCase. Each operation describes its scope, required policy, content types, parameters, success and applicable errors, with fictional examples. Required fields, nullability (`nullable: true`), formats, bounds and defaults are explicit, and strict inputs use `additionalProperties: false`. Shared headers, errors and security come from `shared/`. Conditional rules, retries, concurrency, pagination, filters, sorting and deprecation are described where they apply. Established field and enum spellings are kept.

Review removals, tighter accepted input, changed output, operation IDs and security against the approved base. Record the owner decision, migration period and deprecation path before introducing a breaking version. The step-by-step chore workflow is in [openapi/README.md](openapi/README.md). Runtime DTOs and the generated spec must agree.
