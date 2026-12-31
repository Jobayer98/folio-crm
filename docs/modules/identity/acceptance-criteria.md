# MOD-IDN Identity: acceptance criteria (expansion)

Status: Accepted 2026-12-21 (D139, D150).
Authoritative for: `AC-IDN-011` onward. The built M02 criteria AC-IDN-001 to 010 stay in [specification §D](specification.md#d-acceptance-criteria-inline-retrospective). Categories as in [Files](../files/acceptance-criteria.md).

## Expansion: multi-factor authentication, proposed (D139)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-IDN-011 | Given setup, then the secret is stored encrypted, MFA is not on until one valid code is confirmed, and 10 recovery codes are shown once and stored hashed | 014 | TC-IDN-011 | S |
| AC-IDN-012 | Given MFA on, when the password is correct, then no session cookie is set and the response is `MFA_REQUIRED` with a challenge token; a valid code then issues the session | 015 | TC-IDN-012 | S, A |
| AC-IDN-013 | Given 5 wrong codes on one challenge, or an expired challenge, then the challenge is dead and sign-in starts again | 015 | TC-IDN-012 | B, A |
| AC-IDN-014 | Given a code already used, or a code two steps old, then it is refused | 015 | TC-IDN-011 | A, B |
| AC-IDN-015 | Given a recovery code, then it signs in once, cannot be used again, and the user gets an email | 015 | TC-IDN-012 | S, D |
| AC-IDN-016 | Given disable or regenerate without a current code, then 403; with one, it succeeds and every other session is revoked | 016 | TC-IDN-012 | A, S |
| AC-IDN-017 | Given a workspace requiring MFA and a member without it, then every request to that workspace returns 403 `MFA_SETUP_REQUIRED` until setup; other workspaces are unaffected; an Owner without MFA cannot turn the policy on | 017 | TC-IDN-012 | A, X |
| AC-IDN-018 | Given setup, code step, recovery codes and the policy prompt, then states render at 390 and 1440 px, keyboard only, with the code field using one-time-code autocomplete | 014, 017 | TC-IDN-013 | S |

## Demo account (D238)

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-IDN-019 | Given no setting, no account or a disabled one, then `POST /auth/demo` returns 404 and no cookie; without the setting no page mentions a demo | 018 | TC-IDN-014, 015 | B |
| AC-IDN-020 | Given the demo is on, then one request with a valid CSRF proof signs in for 1 day; the identity carries `demo: true`, also after a refresh, which does not extend the day | 018 | TC-IDN-014 | S, B |
| AC-IDN-021 | Given a visitor, then lists, records and searches of the demo workspace answer; other workspaces, audit, invitations and API keys do not | 018 | TC-IDN-014 | S, X |
| AC-IDN-022 | Given a visitor, then every documented change that takes a session returns 403 `DEMO_READ_ONLY` and leaves nothing behind | 018 | TC-IDN-014 | A |
| AC-IDN-023 | Given the set-up command, then it makes one account, read-only role and membership, can be repeated, and refuses an address that belongs to somebody else | 018 | TC-IDN-014 | S, B |
| AC-IDN-024 | Given a password for the demo address, right or wrong, then 401 and no lock; "Forgot password" answers as usual and sends nothing | 018 | TC-IDN-014 | A |
| AC-IDN-025 | Given 21 entries in 15 minutes from one address, then the last returns 429; other addresses still enter, and one visitor signing out leaves the others signed in | 018 | TC-IDN-014 | A |
| AC-IDN-026 | Given the home or sign-in page at 390 and 1440 px, or the keyboard, then "Try the demo" opens the workspace with a banner that leads to registration; somebody signed in keeps their own session | 018 | TC-IDN-015 | S |
