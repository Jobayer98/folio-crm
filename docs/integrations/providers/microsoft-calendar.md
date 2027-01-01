# Provider: Outlook Calendar (`microsoft-calendar`)

Status: Proposed 2026-12-31 (M26-C02, under D84). Part 1 is the verification note required by [Integrations §15](../../modules/integrations/specification.md#15-provider-verification-note-format); part 2 is the adapter design.
Purpose: what Microsoft officially says about writing meetings to a member's Outlook calendar and reading when they are busy, and how Folio's adapter uses it.
Depends on: [Calendar](../../modules/calendar/specification.md) (BR-CAL-002, 005), [Integrations](../../modules/integrations/specification.md) (§11 ports, §12 flows), [Platform](../../modules/platform/specification.md) (safe HTTP client, public endpoint guard).

## In plain terms

A member signs in at Microsoft and lets Folio add their meetings to their calendar and see when they are busy. It works for work, school and personal accounts.

**Microsoft's permission is wider than what Folio does.** Among the permissions read, none covers only the events an app made. The member therefore allows Folio to read and change their whole calendar; Folio's code asks only for times and touches only its own events. `[OPEN: the owner accepts this, or Outlook is left out]`

**No real account was used.** Everything below comes from Microsoft's pages; the open issues need a test account.

## Part 1: Verification note

| | |
|---|---|
| Provider | Microsoft Graph v1.0, Outlook calendar |
| Capability | `calendar` |
| Verified on | 2026-12-31 |
| Reviewer | Claude (M26-C02), for the owner's review |
| Official sources | [getSchedule](https://learn.microsoft.com/en-us/graph/api/calendar-getschedule), [calendarView](https://learn.microsoft.com/en-us/graph/api/user-list-calendarview), [create event](https://learn.microsoft.com/en-us/graph/api/user-post-events), [update event](https://learn.microsoft.com/en-us/graph/api/event-update), [event](https://learn.microsoft.com/en-us/graph/api/resources/event), [subscription](https://learn.microsoft.com/en-us/graph/api/resources/subscription), [create subscription](https://learn.microsoft.com/en-us/graph/api/subscription-post-subscriptions), [permissions](https://learn.microsoft.com/en-us/graph/permissions-reference). Sign-in and app registration: see the [mailbox note](microsoft.md) |

| Section | What the official pages say |
|---|---|
| Permissions | Creating, changing and deleting events needs `Calendars.ReadWrite`; no administrator by default; personal accounts too. Subscriptions to events are documented with `Calendars.Read` |
| Busy times | `getSchedule` does not work for personal accounts, and returns subjects. `GET /me/calendarView` works for all accounts, lists single occurrences of repeating events between two times, and takes `$select`. Times are in UTC unless `Prefer: outlook.timezone` says otherwise |
| `showAs` | `free`, `tentative`, `busy`, `oof`, `workingElsewhere`, `unknown`. An all-day event starts and ends at midnight |
| Events | `POST /me/events` answers `201`. `transactionId` keeps a repeated request from making a second event. Attendees are always sent an invitation; it cannot be turned off. `PATCH` changes the fields given. `Prefer: IdType="ImmutableId"` keeps IDs stable |
| Delivery | A subscription to `me/events` lasts under 7 days and starts with the same address check as for mail. Notices carry `clientState` (at most 128 characters) and the event's path, not its content. A second subscription for the same resource answers `409` |

**Open issues** (to check with a real test account before release):

1. What `POST` answers when a `transactionId` is repeated, and for how long Microsoft remembers it. Folio takes a `409` as "already made" and looks for the event by its `transactionId` in the days around it; if it finds none, it makes a new one. If Microsoft forgets the ID, or the meeting moved by days in between, a second event could remain.
2. The form of the notice's `resource` for personal accounts. If it names no user ID, those calendars are only read every 15 minutes.
3. Whether `calendarView` returns the same immutable IDs as `POST`. Folio leaves its own events out by ID.
4. The largest page `calendarView` gives. Folio asks for 200 and follows the next page.

**Expiry.** Re-verify before any adapter change and by 2027-12-31 at the latest.

## Part 2: Adapter design

| Field | Value |
|---|---|
| `code`, `category`, `authKind`, `intake` | `microsoft-calendar`, `CALENDAR`, `OAUTH2`, `PER_APP` |
| `scopes` | `offline_access`, `User.Read`, `Calendars.Read`, `Calendars.ReadWrite`. A grant without the last is refused |
| `allowedHosts` | `graph.microsoft.com`, `login.microsoftonline.com` |
| Server settings | `MICROSOFT_CALENDAR_CLIENT_ID` and `MICROSOFT_CALENDAR_CLIENT_SECRET`: offered only with both, or with credentials stored in the platform admin. Optional, for push: `MICROSOFT_CALENDAR_PUSH_URL` (Folio's public `/hooks/p/microsoft-calendar` address) and `MICROSOFT_CALENDAR_PUSH_SECRET`, at most 128 characters |

- **The default calendar.** Folio's meetings go beside the member's own events. When busy times are read, Folio's events are left out by ID.
- **Times only.** `$select` asks for the ID, the times, `showAs`, all-day and canceled; never for a subject, place or attendee.
- **What is busy.** Everything but `free` and `workingElsewhere`. An all-day event covers the day in the zone of the member's working hours, or else the workspace's.
- **Nobody is invited.** Folio sends no attendees, because Microsoft would write to them.
- **All or nothing.** At most 38 pages are read. More is a failure, since a calendar read in part would look free. A next page is followed only on Graph itself.
- **Push.** Every notice's `clientState` is compared in constant time. A notice only asks for a sync. The subscription is renewed a day before it ends and removed on disconnect.
- **Errors.** `401` and `403` mean the grant is refused, `429` slows down, `5xx` may pass, `400` and `413` on a write mean the event was refused.
