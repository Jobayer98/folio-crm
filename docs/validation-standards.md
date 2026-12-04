# Validation and normalization

Status: Proposed baseline. Limits are initial defaults for owner review.

## In plain terms

- **The server decides.** The browser checks input for a quick response, but the API and database enforce every rule, so bypassing the screen does not bypass validation.
- **Data is never silently changed or cut short.** Too-long or malformed input is rejected with a clear field error, never truncated or rounded.
- **Values are stored in one standard form:** lowercase email, international (E.164) phone numbers, exact-decimal money, UTC times. They are displayed in the user's local format.

## Field rules

| Field | Rule |
|---|---|
| Email | Trim surrounding whitespace; max 254 bytes; practical syntax checked with a maintained validator. Lowercased for uniqueness, with the display address preserved where supported. No Gmail dot/plus rewriting. Verification, not syntax, proves ownership. Internationalized mailboxes are deferred unless tested |
| Phone | libphonenumber-js (approved as a production dependency, D33) with an explicit country (the workspace's default phone region, or the user's choice). Stored as E.164 (`+` and up to 15 digits) and displayed localized. A separate extension only if supported. Never assume one country for every tenant; reject ambiguous local input without a region |
| Name / title | Trim; non-empty where required; max 200 Unicode code points; international names, punctuation and spaces accepted |
| Notes / description / reason | Plain text, max 5000 code points, line breaks kept; NUL and inappropriate control characters rejected |
| URL | Max 2048 characters; absolute http/https only; never fetched by the server. Domain fields validated separately as hostnames |
| Money | Decimal string, max 16 integer digits and 2 decimals (0–9999999999999999.99, `NUMERIC(18,2)`). Reject negatives, exponents, NaN, Infinity, commas and extra precision; never round silently. Use decimal arithmetic, never JS floating point |
| Probability | Integer 0–100; WON = 100, LOST = 0 |
| Quantity / count | Integer in a safe, domain-specific range; default 0–1,000,000 for user-entered counts if introduced |
| Date / time | Strict `YYYY-MM-DD` dates; ISO timestamps with offset; stored in UTC; displayed in the workspace's IANA timezone; impossible dates rejected |
| IDs / enums | UUID syntax plus existence and tenant checks; exact allowlisted enum values |
| Search / pagination | Search 100 characters, filter depth 3, 20 leaves, 100 `in` values, 2 sort fields, max 100 rows |

The money cap is a storage ceiling, not a business limit. Tighter business caps need a documented product decision.

## Rules for engineers

### General
- Shared pure constants and schemas live in `packages/contracts`, where compatible with the canonical YAML and Nest runtime validation; no server-only dependencies in the browser. Database constraints enforce durable invariants. Validate before every write, including imports and jobs.
- Reject unknown fields and implicit coercion. In PATCH, an omitted field means unchanged. `null` clears only explicitly nullable fields. Empty strings become `null` only for documented optional fields. Return stable field paths and error codes; never echo secrets.
- PostgreSQL `numeric` can round on insert, so validate scale before SQL. Add `CHECK amount >= 0 AND amount <= max` (which also rejects NaN), probability bounds and relevant length constraints. Align Unicode counting between JS and PostgreSQL; the email byte limit is separate. Required fields and conditional rules (loss reason, active assignee, stage validity) belong to domain validation.

### Wire constraints
Mirror the field table in module YAML whenever a field is exposed: `format: uuid`, `date` or `date-time`, bounded integers, enumerated strings and decimal-string money patterns. Describe E.164 normalization, region selection, email byte limits, code-point counts and normalization order alongside the schema. Omission and JSON `null` have distinct meanings. Document filter depth and leaf limits in the query contract and enforce them during traversal. Validate boundary fixtures at the HTTP handler and against the contract, taking pre-validation normalization into account.

### UX and tests
- Use the reusable EmailInput, PhoneInput, MoneyInput, NumberInput, TextField, TextArea and DateField with labels, hints, accessible errors and length counters where useful. Input mode is a hint, not validation. Allow intermediate typing; validate on blur and submit; keep input on failure. Format for locale on display only and send canonical values. No numeric spinners for phone or money. No duplicated validation logic per screen.
- Test empty, null and omitted values; min, max and one beyond; Unicode; whitespace; malformed email; international phones; negative, huge and over-precise money; exponents and non-finite values; direct API bypass; and DB constraints.
