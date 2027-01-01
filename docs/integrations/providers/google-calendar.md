# Provider: Google Calendar (`google-calendar`)

Status: Proposed 2026-12-31 (M26-C02, under D84). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Google officially says about writing meetings to a member's calendar and reading when they are busy, and how Folio's adapter uses it.
Depends on: [Calendar](../../modules/calendar/specification.md) (BR-CAL-002, 005), [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows), [Platform](../../modules/platform/specification.md) (safe HTTP client, public endpoint guard).

## In plain terms

A member signs in at Google and lets Folio do two things: keep a calendar of its own, named "Folio", in their account, and see when their main calendar is busy. Folio cannot read or change the events they made themselves.

**No real account was used.** Everything below comes from Google's pages; the open issues need a test account.

## Part 1: Verification note

| | |
|---|---|
| Provider | Google Calendar API v3 |
| Capability | `calendar` |
| Verified on | 2026-12-31 |
| Reviewer | Claude (M26-C02), for the owner's review |
| Official sources | [scopes](https://developers.google.com/workspace/calendar/api/auth), [freebusy.query](https://developers.google.com/workspace/calendar/api/v3/reference/freebusy/query), [events.insert](https://developers.google.com/workspace/calendar/api/v3/reference/events/insert), [events.update](https://developers.google.com/workspace/calendar/api/v3/reference/events/update), [events.delete](https://developers.google.com/workspace/calendar/api/v3/reference/events/delete), [events.watch](https://developers.google.com/workspace/calendar/api/v3/reference/events/watch), [calendars.insert](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert), [push](https://developers.google.com/workspace/calendar/api/guides/push), [quota](https://developers.google.com/workspace/calendar/api/guides/quota), [errors](https://developers.google.com/workspace/calendar/api/guides/errors), [OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect), [OAuth scopes](https://developers.google.com/identity/protocols/oauth2/scopes) |

| Section | What the official pages say |
|---|---|
| Permissions | `calendar.app.created`: make secondary calendars and manage events on them; accepted by `calendars.insert` and by events insert, update, delete and watch. `calendar.events.freebusy`: availability only; accepted by `freebusy.query` and `events.watch`. `calendar.freebusy` is not accepted by `events.watch`. A public app that uses these may need Google's verification |
| Account | `openid email`: the userinfo endpoint gives `sub` (stable, never used again for someone else) and `email` |
| Busy times | `POST /freeBusy` with a start, an end and calendar IDs answers `busy[{start, end}]` per calendar, or `errors[]`. No titles |
| Events | The client may choose the ID: `a`–`v` and `0`–`9`, 5 to 1,024 characters, unique per calendar. A second insert with it answers `409 duplicate`. `PUT` replaces the whole event. `sendUpdates=none` tells nobody |
| Delivery | `events.watch` opens a channel with an ID (64 characters at most), an HTTPS address and a token (256 at most). It lasts a week unless asked for less, and is never renewed: a new one is opened. Notices have headers only and **no body**; the first has the state `sync`. `500`, `502`, `503` and `504` are retried. Some notices are dropped |
| Limits | 10,000 requests a minute per project, 600 per user. Over it: `403` or `429` with a reason such as `rateLimitExceeded` |

**Open issues** (to check with a real test account before release):

1. Whether the scopes count as sensitive, and what Google's verification of the app then asks for.
2. The longest range `freebusy.query` takes. The page does not state it. Folio asks for 91 days in parts of at most 60.
3. Whether `PUT` brings back an event that was deleted in Google. If it does not, Folio makes a new one.
4. Whether revoking a grant ends every grant of the person to the same Google project. Until that is known, **use another Google Cloud project than Gmail's**, so that disconnecting a calendar cannot disconnect a mailbox.
5. Whether a notice without a body always has a `Content-Type` that Folio's public endpoint takes (`application/json`).

**Expiry.** Re-verify before any adapter change and by 2027-12-31 at the latest. Google announces new quota tiers from 2027-04-01.

## Part 2: Adapter design

| Field | Value |
|---|---|
| `code`, `category`, `authKind`, `intake` | `google-calendar`, `CALENDAR`, `OAUTH2`, `PER_APP` |
| `scopes` | `openid`, `email`, `calendar.app.created`, `calendar.events.freebusy`. A grant without both calendar permissions is refused |
| `allowedHosts` | `accounts.google.com`, `oauth2.googleapis.com`, `openidconnect.googleapis.com`, `www.googleapis.com` |
| Server settings | `GOOGLE_CALENDAR_CLIENT_ID` and `GOOGLE_CALENDAR_CLIENT_SECRET`: offered only with both, or with credentials stored in the platform admin. Optional, for push: `GOOGLE_CALENDAR_PUSH_URL` (Folio's public `/hooks/p/google-calendar` address) and `GOOGLE_CALENDAR_PUSH_SECRET` |

- **A calendar of Folio's own.** The first sync makes it. Because busy times are read from the main calendar only, Folio's own events are never among them. If the member deletes it, the next write makes a new one with every meeting ahead.
- **No second event.** The event's ID is chosen before the first attempt, so an attempt whose answer was lost is repeated as a change.
- **Push.** The channel's token is `<account>.<HMAC of the channel ID and the account>` with the server's secret, compared in constant time. A notice only asks for a sync. A new channel is opened a day before the old one ends. Channels are not closed on disconnect: their notices find no account and end within a week.
- **Errors.** Reasons about limits slow down; other `401` and `403` mean the grant is refused, except for `accessNotConfigured` and a refused notice address, which are faults of the server's setup. `400` on a write means the event was refused. An answer without busy times is a failure, never "free".
