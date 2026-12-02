# Validation and normalization
Server is authoritative; client mirrors rules for UX. Shared pure constants/schemas in packages/contracts where compatible with the canonical YAML and Nest runtime validation; no server-only dependencies in browser. Database constraints enforce durable invariants. Validate before writes, including imports/jobs. Reject unknown fields and implicit coercion. PATCH omitted means unchanged; null only clears explicitly nullable fields; empty strings normalized to null only for documented optional fields. Return stable field paths and error codes; never echo secrets.

| Field | Proposed baseline |
|---|---|
| Email | Trim surrounding whitespace, max 254 bytes, validate practical email syntax using maintained validator; lowercase normalized identity for uniqueness as existing policy, preserve display address where supported; no Gmail dot/plus rewriting. Verification proves control, syntax does not. Internationalized mailbox support deferred unless explicitly tested. |
| Phone | Use libphonenumber-js with explicit country selector/default from workspace configuration or user choice; parse and validate, store E.164 (+ and up to 15 digits), display localized format; optional extension separate only if supported. Never assume Bangladesh for every tenant; reject ambiguous local input without region. |
| Name/title | Trim, nonempty where required, max 200 Unicode code points; accept international names, punctuation and spaces. |
| Notes/description/reason | Plain text, max 5000 code points, preserve intentional line breaks, reject NUL and inappropriate control characters. |
| URL | Max 2048 chars, parse absolute HTTP/HTTPS only; no server fetching. Domain field separately validated as hostname. |
| Money | Decimal string, max 16 integer digits and 2 fractional digits, 0–9999999999999999.99 (NUMERIC(18,2)); reject negatives, exponent notation, NaN, Infinity, commas in wire format, excess precision; no silent rounding. Use decimal arithmetic, never JS floating point for accounting. |
| Probability | Integer 0–100; WON=100, LOST=0. |
| Quantity/count | Integer, safe range and domain-specific min/max; default nonnegative and <= 1000000 for user-entered counts if introduced. |
| Date/time | Strict valid YYYY-MM-DD for dates, ISO timestamp with offset for instants, store UTC; workspace IANA timezone for display; reject impossible dates. |
| IDs/enums | UUID syntax and existence/tenant checks; exact allowlisted enum values. |
| Search/pagination | Existing API limits: search 100 chars, depth 3, 20 leaves, 100 IN values, max 2 user sort fields, max 100 rows. |

Money cap is a storage-compatible ceiling, not a recommended business transaction size; tighter business caps require documented product decision. PostgreSQL numeric can round on insertion: validate scale before SQL. Add CHECK amount >= 0 and <= maximum (also rejects NaN), probability bounds and relevant length constraints. Align Unicode counting between JS and PostgreSQL; email byte limit separate. Never silently truncate data. Required fields and conditional rules (loss reason, active assignee, stage validity) belong to domain validation.

## Wire constraints

Mirror the field table in module YAML whenever a field is exposed. Use `format: uuid`, `date` or `date-time` as appropriate, bounded integers, enumerated strings and decimal-string money patterns. Describe E.164 normalization, region selection, email byte limits, Unicode code point counts and normalization order alongside the schema. Omission and JSON null have independent meanings. Document filter depth/leaf limits in the query contract and enforce them during traversal. Validate boundary fixtures both at the HTTP handler and against the contract, taking pre-validation normalization into account.

## UX and tests
Use reusable EmailInput, PhoneInput, MoneyInput, NumberInput, TextField, TextArea, DateField with labels, hints, accessible errors, max length counters where useful. Input mode is a hint, not validation. Allow intermediate typing states; validate on blur/submit, preserve user input on failure. Locale formatting for display only; canonical API values. Avoid numeric input spinners for phone/money. Test empty/null/omitted, min/max and one beyond, Unicode, whitespace, malformed email, international phones, negative/huge/overprecision money, exponent and nonfinite values, direct API bypass and DB constraints. No duplicate validation logic per screen.
