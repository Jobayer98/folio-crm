# Security baseline — mandatory from first chore
Use OWASP ASVS Level 2 as a review target, not a certification claim. Threat model: anonymous abuse, stolen sessions, malicious workspace members, cross-tenant IDOR, injection, leaked secrets, compromised dependencies and unreliable jobs.

## Identity and access
- Follow api-contracts.md session lifetimes and rotation. Argon2id with at least 19 MiB memory, 2 iterations, parallelism 1; benchmark and increase where practical. Passwords 12–128 characters, allow spaces and Unicode, never trim or silently truncate. Reject known compromised passwords where a privacy-preserving check is available; never transmit plaintext passwords. No arbitrary periodic rotation.
- Generate opaque reset/verification/invitation/refresh secrets with CSPRNG (at least 32 bytes); store hashes, expire and consume atomically. Generic auth/recovery errors; revoke sessions on password reset. Serialize refresh and detect replay. Never log tokens.
- HTTPS, HttpOnly Secure cookies in production, SameSite=Lax, CSRF token plus Origin verification for unsafe requests. Same-origin deployment preferred; explicit CORS allowlist if needed, never wildcard credentialed CORS. Configure trusted proxies explicitly.
- Authenticate, resolve active membership, authorize action and record scope on every request. Deny by default. Never trust role, workspace or owner from client. Scope counts, joins, search, exports, jobs and caches. Test every role and cross-tenant ID substitution.
- PostgreSQL app role not owner/superuser/BYPASSRLS; transaction-local tenant context on same pooled connection, fail closed on absent/empty context. Composite tenant FKs. Separate migration and narrowly scoped bootstrap/relay roles; no unrestricted worker access to customer records. Test pool reuse and RLS with real app credentials.

## Input and output security
- Strict DTO allowlists, explicit response projections, parameterized SQL; never accept raw SQL, arbitrary column names, HTML or executable metadata. Bound filter depth, leaves, pagination and request body (default 256 KiB JSON). Reject mass assignment of role, tenant, audit and system fields.
- Render user text as text; no dangerouslySetInnerHTML for CRM notes. Restrict links to approved http/https schemes, no javascript/data URLs. Do not fetch user-supplied URLs server-side in MVP. CSP with nonce/hash as framework requires, frame-ancestors none, nosniff, Referrer-Policy, HSTS on HTTPS production after verification. No sensitive responses in shared caches; auth/private API responses no-store.
- Rate limits initial defaults: login 10 attempts/15 min per account and IP, recovery 5/hour per account and IP, general API 120/min per authenticated identity (separate limits for expensive reports); tune using observed traffic, return 429 and Retry-After. Avoid permanent account lockout. Define Redis outage behavior: fail closed for auth abuse-sensitive endpoints, bounded fallback or 503 elsewhere.

## Data and operations
- Secrets via environment/secret store, never git, client bundles or logs; separate environments and least-privilege credentials. TLS for remote DB/Redis, private network, no public DB/Redis ports. Encrypt disks/backups; document key rotation and restore. No real customer data in seeds/tests.
- Redact passwords, tokens, cookies, authorization headers, sensitive PII and request bodies from logs/traces. Audit actor/action/target/time and safe changed fields; restrict audit access, append-only app permissions. Define retention/deletion policy before real customer onboarding; legal jurisdiction and retention require owner approval.
- Jobs carry IDs not sensitive payloads where possible; revalidate tenant and recipient, idempotency, bounded retries, dead-letter/replay with authorization. No external calls in DB transactions.
- CI: secret scanning, dependency audit, static checks, lint/typecheck/test/build, container scanning before release. Pin lockfile, review dependency changes; block known exploitable critical/high findings unless explicit documented risk acceptance. Never auto-fix by blindly upgrading major versions.
- Monitor auth abuse, denied access, error rates, queue backlog, backup failures. Incident runbook: contain, revoke/rotate, preserve redacted evidence, assess impact, restore and notify as applicable. Verify backup restore and rollback before release.

## Interactive documentation

Serve `/api/docs` and `/api/docs-json` in development. Keep both disabled in production unless a separately approved access policy protects both endpoints. Load the reviewed bundle, keep Swagger credential persistence off, and exclude credentials, live challenges, tenant data and sensitive headers from examples and recorded evidence. Registration and verification are public commands with a CSRF cookie, matching header and Origin check. Add session-cookie security requirements only to operations that actually authenticate sessions. Document the server's authorization and concealed-resource behavior per operation. Swagger requests must pass the same security checks as other clients.

## Per-chore security gate
Record threat/permission changes, negative tests (unauthenticated, wrong role, other workspace, malformed/oversized payload, injection, stale version where applicable), secret/log review and results. Release gate adds CSRF, XSS, rate limit, refresh replay, RLS pooling, dependency scans and restore drill. No claims of guaranteed security or compliance; unresolved high-risk issues block release.
