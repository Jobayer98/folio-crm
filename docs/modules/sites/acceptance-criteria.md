# MOD-SIT Sites: acceptance criteria

Status: Accepted 2026-12-21 (D148, D150).
Authoritative for: `AC-SIT-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-SIT-001 | Given a block with HTML, a script URL, an unknown block type or a 41st block, then 400 naming the block; text with `<script>` renders as plain text | 001 | TC-SIT-001 | V, A |
| AC-SIT-002 | Given a page slug already used in the site, then 409 | 001 | TC-SIT-001 | D |
| AC-SIT-003 | Given an SVG, a file over 5 MiB, or an image with a mismatched type, then the asset is refused; an accepted image has its metadata removed | 006 | TC-SIT-003 | V, B |
| AC-SIT-004 | Given a published page, then later draft edits do not change it until published again; restoring version 1 publishes a copy as a new version | 002 | TC-SIT-002 | S |
| AC-SIT-005 | Given a Manager, then they can edit and preview but get 403 on publish | 002 | TC-SIT-002 | A |
| AC-SIT-006 | Given a published page, then it is served from the pages origin with no cookies, `Content-Security-Policy` without inline script, and `nosniff` | 002 | TC-SIT-002 | S |
| AC-SIT-007 | Given a form block submission with UTM values, then one lead is created with source naming the page and the UTM values | 003 | TC-SIT-003 | S |
| AC-SIT-008 | Given a custom domain without the TXT record, then it stays `PENDING` and is not served; with both records it becomes `VERIFIED` and serves over TLS | 004 | TC-SIT-004 | A, S |
| AC-SIT-009 | Given a funnel of 3 pages and visits, then daily unique visitors and step conversion match the counted rows | 005 | TC-SIT-004 | S |
| AC-SIT-010 | Given visits, then no cookie is set and no address or user agent is stored | 005 | TC-SIT-004 | A |
| AC-SIT-011 | Given a plan's site limit reached, then creating a site returns 402 `LIMIT_REACHED` | 007 | TC-SIT-002 | B |
| AC-SIT-012 | Given a locked workspace, then its pages show the neutral unavailable page and forms refuse posts; given the editor, then its states render at 390 and 1440 px, keyboard only | 007 | TC-SIT-005 | X, S |
