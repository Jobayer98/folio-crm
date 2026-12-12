# Security

Status: Proposed baseline, mandatory from the first chore. Review target: OWASP ASVS Level 2. That is a target, not a certification claim.

## In plain terms

| Risk | How it is handled | Built? |
|---|---|---|
| Someone guesses or steals a password | Strong hashing (Argon2id), 12–128 character passwords, rate-limited sign-in and recovery, generic error messages | ✅ M02 |
| A stolen session is reused | Short-lived access tokens, rotating refresh tokens; reusing an old token signs out the whole session family; a password reset signs out every session | ✅ M02 |
| A malicious website submits forms as the user | CSRF token plus Origin check on every change | ✅ M02 |
| One customer sees another customer's data | Every request checks workspace membership, and the database itself blocks cross-workspace rows (row-level security). Tested by swapping IDs between workspaces | M03 |
| A team member sees or changes records beyond their role | Deny by default; role and ownership checked on the server for every list, search, count, report and job | M03 onward |
| Malicious input (SQL injection, scripts in notes) | Strict input allowlists, parameterized SQL, user text always rendered as text | Every chore |
| Leaked secrets or personal data in logs | Secrets only in environment variables; passwords, tokens and cookies redacted from logs | Every chore |
| Compromised dependencies | Lockfile pinning, `pnpm audit` and secret scanning in CI | ✅ M01 |
| Lost data | Encrypted daily off-site backups and tested restores | M10 |

Threat actors considered: anonymous abusers, holders of stolen sessions, malicious workspace members, cross-tenant ID guessing (IDOR), injection, leaked secrets, compromised dependencies and unreliable background jobs.

Threat model: [architecture/threat-model.md](architecture/threat-model.md) (system boundaries and M03 scope, drafted 2026-12-04; each later milestone adds its section before it starts).
`[OPEN]` Data retention, deletion policy and legal jurisdiction need owner approval before real customers are onboarded.

## Rules for engineers

### Identity and access
- Session lifetimes and rotation follow [api-contracts.md](api-contracts.md#conventions). Argon2id with at least 19 MiB memory, 2 iterations and parallelism 1; benchmark and increase where practical (64 MiB selected in M02). Passwords are 12–128 characters; spaces and Unicode are allowed; never trim or silently truncate. Reject known compromised passwords where a privacy-preserving check is available; never transmit plaintext passwords. No forced periodic rotation.
- Reset, verification, invitation and refresh secrets come from a CSPRNG (at least 32 bytes). Store hashes, expire and consume atomically. Auth and recovery errors are generic. Revoke sessions on password reset. Serialize refresh and detect replay. Never log tokens.
- HTTPS, HttpOnly and Secure cookies in production, `SameSite=Lax`, a CSRF token plus Origin check on unsafe requests. Prefer same-origin deployment; if CORS is needed, use an explicit allowlist and never wildcard credentialed CORS. Configure trusted proxies explicitly.
- On every request: authenticate, resolve active membership, authorize the action, and record scope. Deny by default. Never trust role, workspace or owner values from the client. Scope counts, joins, search, exports, jobs and caches. Test every role and cross-tenant ID substitution.
- The PostgreSQL app role is not owner or superuser and has no BYPASSRLS. Tenant context is transaction-local on the same pooled connection and fails closed if absent or empty. Composite tenant FKs. Separate migration and narrowly scoped bootstrap and relay roles; workers have no unrestricted access to customer records. Test pool reuse and RLS with real app credentials.

### Input and output
- Strict DTO allowlists, explicit response projections, parameterized SQL. Never accept raw SQL, arbitrary column names, HTML or executable metadata. Bound filter depth, leaves, pagination and request body (default 256 KiB JSON). Reject mass assignment of role, tenant, audit and system fields.
- Render user text as text; no `dangerouslySetInnerHTML` for CRM notes. Links may only use http or https, never `javascript:` or `data:`. No server-side fetching of user-supplied URLs in the MVP.
- Headers: CSP with a nonce per page, set in `apps/web/proxy.ts`; inline styles are allowed (D95), `frame-ancestors 'none'`, `nosniff`, Referrer-Policy, and HSTS on HTTPS production after verification. Private and auth responses are `no-store`; no sensitive responses in shared caches.
- Initial rate-limit defaults (tune with observed traffic; return 429 and `Retry-After`): login 10 per 15 min per account and IP; recovery 5 per hour per account and IP; general API 300 per minute per user (120 until it was measured, D95), with separate limits for expensive reports. No permanent account lockout. If Redis is down, abuse-sensitive auth endpoints fail closed; elsewhere use a bounded fallback or 503.

### Data and operations
- Secrets come from the environment or a secret store, never from git, client bundles or logs. Separate environments and least-privilege credentials. TLS for remote DB and Redis, a private network, and no public DB or Redis ports. Encrypt disks and backups; document key rotation and restore. No real customer data in seeds or tests.
- Redact passwords, tokens, cookies, authorization headers, sensitive personal data and request bodies from logs and traces. Audit records actor, action, target, time and safe changed fields; audit access is restricted and app permissions are append-only.
- Jobs carry IDs rather than sensitive payloads where possible. Revalidate tenant and recipient, use idempotency, bound retries, and authorize dead-letter replay. No external calls inside DB transactions.
- CI: secret scanning, dependency audit, static checks, lint/typecheck/test/build, and container scanning before release. Review dependency changes. Block known exploitable critical or high findings unless there is a documented risk acceptance. Never blindly upgrade major versions to fix an audit.
- Monitor auth abuse, denied access, error rates, queue backlog and backup failures. Incident runbook: contain, revoke and rotate, preserve redacted evidence, assess impact, restore and notify as applicable. Verify backup restore and rollback before release.

### Interactive API docs
Serve `/api/docs` and `/api/docs-json` in development only. Keep both disabled in production unless a separately approved access policy protects them. Load the reviewed bundle, keep Swagger credential persistence off, and exclude credentials, live challenges, tenant data and sensitive headers from examples and evidence. Add session-cookie security requirements only to operations that authenticate sessions. Document authorization and concealed-resource behavior per operation. Swagger requests pass the same security checks as any other client.

### Security gate for every chore
Record threat and permission changes, negative tests (unauthenticated, wrong role, other workspace, malformed or oversized payload, injection, stale version where applicable), the secret and log review, and the results. The release gate adds CSRF, XSS, rate limits, refresh replay, RLS pooling, dependency scans and a restore drill. No claims of guaranteed security or compliance. Unresolved high-risk issues block release.
