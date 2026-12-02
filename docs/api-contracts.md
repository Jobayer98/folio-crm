# API contract baseline
Prefix /api/v1; tenant prefix /workspaces/:workspaceId. JSON camelCase; UUID strings, ISO UTC timestamps, YYYY-MM-DD date-only, money decimal strings. Strict DTO allowlists; reject unknown mutation fields. Author each API change in the module YAML before implementation. Success single {data: object}, list {data: [], nextCursor: string|null}; errors {error:{code,message,details?,requestId}}. 201 create, 200 read/update/commands, 204 logout/archive when no body; 400 invalid input, 401 unauthenticated, 403 denied action, 404 invisible/missing record, 409 stale version/duplicate/idempotency conflict, 429 rate limit, 503 unavailable. Never expose SQL errors.
The table is the MVP route plan. The five published operations are enumerated in the [canonical contract](openapi/openapi.yaml).

| Module | Routes relative to prefix | Input essentials |
|---|---|---|
| Auth (global) | POST /auth/register, /login, /refresh, /logout, /verify, /forgot-password, /reset-password; GET /auth/me | email/password/name; token for verify/reset; cookie for refresh |
| Workspace (global) | GET/POST /workspaces; POST /invitations/accept | name,currency,timezone; invitation token |
| Membership | GET /memberships; POST /invitations; PATCH /memberships/:id; CRUD /teams; PUT /teams/:id/members/:membershipId | role/status; email/role; isManager |
| Companies/contacts/leads | GET/POST collection; GET/PATCH/DELETE /:id | explicit fields from database design, DELETE archives |
| Leads | POST /leads/:id/assign, /transition, /convert | ownerMembershipId; status/reason; conversion body below |
| Pipelines | GET/POST /pipelines; PATCH/DELETE /pipelines/:id; POST /pipelines/:id/stages; PATCH/DELETE /pipelines/:id/stages/:stageId | name, category, probability, position |
| Deals | GET/POST /deals; GET/PATCH/DELETE /deals/:id; POST /deals/:id/move, /reorder, /reopen; GET /deals/:id/history | title, amount, pipelineId, stageId, companyId, contactIds, expectedVersion on edits |
| Engagement | POST /activities; GET /timeline?targetType=&targetId=; GET/POST /tasks; PATCH /tasks/:id; POST /tasks/:id/complete, /cancel; POST /tasks/:id/reminders; PATCH/DELETE /tasks/:id/reminders/:reminderId | targetType/targetId, activity fields; task fields; remindAt |
| Reports | POST /search, /leads/query, /contacts/query, /companies/query, /deals/query; GET /reports/dashboard, /funnel, /stage-duration; GET /audit | query body; start/end dates, pipelineId optional |

Conversion: Idempotency-Key header required; body {contact:{mode:create|reuse,id?,fields?},company:{mode:none|create|reuse,id?,fields?},deal?:{title,amount,pipelineId,stageId}}. Return leadId/contactId/companyId/dealId. Same actor/key/fingerprint returns stored result after authorization; different fingerprint 409. Converted lead with different request 409. No overwrite on reuse. Move body {targetStageId,expectedVersion,beforeDealId?,afterDealId?,lostReason?}; target WON/LOST closes; reopen body {targetStageId,expectedVersion} requires OPEN. Reorder same stage using neighbors; stale neighbors conflict. Server computes sort_order. 
Filter body {filter:{op:and|or,children:[...]},sort:[{field,direction}],limit,cursor}; leaf {field,operator,value}. Allowlisted per entity: eq,in,contains for appropriate text, gte/lte for dates/numbers, isNull for nullable fields. Max depth 3, 20 leaves, 100 in values, 2 sort fields, default 25 max 100 rows. Append ID tie-breaker, explicit null ordering; cursor bound to workspace/filter/sort and validated. Mandatory scope AND outside user tree. Search max 100 chars, per entity limit 10, no unauthorized counts.
Auth default: same-origin HttpOnly Secure production cookies, SameSite=Lax, access 15 min, refresh 30 days absolute, rotating hashed opaque refresh token; validate session revocation, CSRF token and Origin on unsafe requests, local HTTP exception only. Serialize client refresh; replay revokes family; no localStorage tokens. Verification 24h, reset 30min, invitation 7d. Generic forgot-password response. Record exact field lengths and wire schemas in YAML before implementing each endpoint; defaults name/title 200, notes 5000, email 254, page size above. No API breaking changes without decision record.


## Authoring conventions

Use OpenAPI 3.0.3. Keep full versioned paths in the root, including the workspace path parameter when applicable. Reference module Path Items by relative file path and JSON Pointer. Use stable lowerCamelCase operation IDs, module tags and PascalCase named component schemas. Escape literal slashes in pointer keys as `~1`. A module may split files by feature and keep its public references stable.

Describe scope, required policy, content types, parameters, success and applicable errors, along with fictional request/response examples. Express required fields, nullability (`nullable: true` in 3.0), formats, bounds and implemented defaults explicitly. Strict input objects use `additionalProperties: false`. Reference shared components for repeated headers, errors and security. Describe conditional domain rules, retry semantics, concurrency, pagination, filters, sorting and deprecation when applicable. Wire fields and enums retain their established spellings.

Compatible additions remain under `/api/v1`. Review removals, tighter accepted input, changed output, operation IDs and security against the approved base. Record the owner decision, migration period and deprecation path before introducing a breaking version.

## Implemented operations
### Registration and verification (M02-C02)

These global routes operate before a session or workspace exists. Use `GET /api/v1/auth/csrf` to obtain the HttpOnly cookie and JSON `data.token`. Send the cookie, matching `X-CSRF-Token`, exact configured `Origin`, and a JSON body on both POSTs. Responses use `Cache-Control: no-store`.

- `POST /api/v1/auth/register` accepts only `name`, `email` and `password`. It trims names, trims and lowercases email, and hashes the exact password. After local delivery it returns 201 with `data.status = "verification_required"`. Matching credentials can request another link on a pending registration. Other duplicates receive 409. A 503 after a delivery failure can be retried with the original credentials.
- `POST /api/v1/auth/verify` accepts only `token`. The local email contains a 32-byte random secret in the URL fragment. The browser submits it after confirmation. A successful command returns 200 with `data.status = "verified"`. An expired, consumed or unrecognized challenge receives 400. Verification consumes the challenge and marks the account verified in one transaction. Neither command creates a session.
- Local limits allow 20 attempts per operation per API peer address per 15 minutes. Requests through the local web proxy share its loopback address. Redis failure returns 503, throttling returns 429 with `Retry-After`, and failed Origin or CSRF checks return 403. The loopback Mailpit adapter is available in development and tests.

Public health probes under `/api/v1/health` accept GET with no query parameters. Both return `{data:{status:"ok"}}` on success. `/live` checks the process. `/ready` executes a read-only PostgreSQL probe and authenticated Redis PING, returning 503 with code UNAVAILABLE on failure. Unknown query parameters return 400 with code INVALID_INPUT. No account or workspace is required. The bundled contract is in `docs/openapi/generated/openapi.json`.

Exact validation defaults are in validation-standards.md; contract maintenance workflow in openapi/README.md. M08 adds scoped standard field metadata endpoint per metadata-driven-design.md. Runtime DTOs and generated spec must agree.
