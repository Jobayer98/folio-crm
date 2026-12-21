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
