# MOD-CAL Calendar: specification

Status: Proposed 2026-12-21 (D142, expansion batch D138). Accepted 2026-12-21 (D150). Built 2026-12-31: M26-C01, M26-C02; 2027-01-01: M26-C03 (in review).
Purpose: plan meetings with customers, see them in one calendar, and let customers book a time themselves.
Depends on: [Engagement](../engagement/specification.md), [Integrations](../integrations/specification.md), [Notifications](../notifications/specification.md), [Acquisition](../acquisition/specification.md), [Customization](../customization/specification.md), Platform B6, decisions D113, D138, D142.
Authoritative for (once accepted): `REQ-CAL-*`, `BR-CAL-*`, meetings, booking pages, availability.

## In plain terms

A member schedules a meeting with a contact or lead, and it shows in Folio's calendar and in their own Google or Microsoft calendar. Folio reads only *busy* times from the personal calendar, never what the events are. Each member can share a booking link; a customer picks a free slot, and Folio creates the meeting and, if needed, a lead. After a meeting the member marks how it went, which logs it on the timeline.

## A. Overview

| | |
|---|---|
| Module | MOD-CAL, `apps/api/src/calendar/`, schema `packages/database/src/schema/calendar.ts` |
| Layer | Above Engagement, Leads, Customers, Integrations and Notifications. Below Automation and Assistant |
| Release | M26 (wave E2) |
| In scope | Meetings with members and one linked record; day, week and month views; reminders; two-way push to Google and Microsoft calendars with free/busy read; booking pages per member or team round robin; working hours |
| Out of scope | Reading event details from personal calendars; video-meeting creation (Zoom, Meet, Teams links are typed by hand); group events and classes; paid bookings; resource rooms |
| Owned data | `meetings`, `meeting_attendees`, `availability`, `calendar_links`, `calendar_events`, `busy_blocks`, `booking_addresses`, `booking_pages`, `booking_links` |

## B. Requirements

| ID | Requirement | Release |
|---|---|---|
| REQ-CAL-001 | A member schedules, reschedules and cancels a meeting with a title, time, time zone, location or link, member attendees and one linked lead, contact or deal | M26 |
| REQ-CAL-002 | Members see meetings in day, week and month views, for themselves or for members and teams they may see | M26 |
| REQ-CAL-003 | Attendees get an in-app reminder before the meeting; the customer gets an email invitation with an ICS file when the member chooses | M26 |
| REQ-CAL-004 | After its end, a meeting is marked completed, no-show or canceled; completed logs a `MEETING` activity on the linked record | M26 |
| REQ-CAL-005 | A member connects their Google or Microsoft calendar; Folio meetings are written to it and its busy times are read, never its event details | M26 |
| REQ-CAL-006 | Each member sets working hours; availability = working hours minus busy times minus Folio meetings | M26 |
| REQ-CAL-007 | A member or a team publishes a booking page with meeting types; a visitor books a free slot; Folio creates the meeting and links or creates a lead | M26 |
| REQ-CAL-008 | Visitors reschedule or cancel through a private link in their confirmation email | M26 |

## E. Rules

| ID | Rule |
|---|---|
| BR-CAL-001 | **Meeting**: title 1–200, start before end, length 5 minutes to 12 hours, IANA time zone, location ≤ 500 (text or URL), notes ≤ 5,000, 1–20 member attendees, at most one linked record, which stays the same afterwards. The organizer is the creator. Whoever sees a meeting and holds `meetings.write` may change it while it is `SCHEDULED` |
| BR-CAL-002 | **Visibility**: a meeting is seen by its attendees, its organizer and members who can see its linked record. An attendee who cannot see the record gets neither its name nor the customer. Who sees a deal but no contact with the invited address learns only that a customer is invited. Others see the slot as "Busy" in team views: member, start and end only; a canceled meeting is not busy. Another member's calendar needs `members.read`, a team's `teams.read` |
| BR-CAL-003 | **States**: `SCHEDULED → COMPLETED`, `SCHEDULED → NO_SHOW`, `SCHEDULED → CANCELED`. `COMPLETED` and `NO_SHOW` only after the end (409 `MEETING_NOT_OVER`), `CANCELED` at any time. The same outcome again changes nothing. Only `COMPLETED` logs an activity, once, through Engagement's public call: title, notes and start time; none without a linked record |
| BR-CAL-004 | **Reminders**: 15 minutes before (member may choose 0, 5, 15, 30, 60). Sent as in-app notifications by job to every member attendee, once per start: a moved meeting is reminded again. One time per meeting; a member who wants none turns the kind off. None for a meeting that is over or not `SCHEDULED`; a late one only while the meeting still runs |
| BR-CAL-011 | **Customer invitation** (REQ-CAL-003): sent by Folio's mail with an ICS file, to the linked lead or contact or the deal's primary contact as the organizer sees them, never to a typed address. A change of title, time, zone or location and a cancellation before the end send another email; notes and attendees are never in it. The file asks for no reply. At most 50 an hour per member and per workspace `[OPEN: confirm the limit]` |
| BR-CAL-012 | **Working hours**: per member, whole week at once; up to 4 separate stretches a day in one IANA zone; an end may be midnight. None until the member sets them `[OPEN: a default week]` |
| BR-CAL-005 | **Calendar sync**: Integrations connection with the `calendar` capability, scope limited to free/busy read and writing events Folio created. Folio stores only busy start and end (`busy_blocks`), refreshed every 15 minutes and on push notice, kept 60 days ahead and deleted after they pass. Details: [calendar sync](#calendar-sync) |
| BR-CAL-006 | **Booking page**: slug unique per workspace; meeting types (name, length 15–240 min, buffer before and after 0–60, minimum notice 0–14 days, horizon 1–90 days, questions from a closed field list); owner is one member or a team (round robin among available members). Details: [booking](#booking) |
| BR-CAL-007 | **Booking**: public, through the B6 guard, honeypot and signed time token like forms; the slot is rechecked and reserved under a lock in the booking's unit of work, so two visitors never get one slot (409 `SLOT_TAKEN`). The visitor's email matches an existing contact or lead; otherwise a lead is created with source `Booking page` |
| BR-CAL-008 | **Visitor links**: reschedule and cancel tokens are random, stored as hashes, valid until the meeting starts. They open one meeting only; after a cancellation they are 404 |
| BR-CAL-009 | **Permissions**: `meetings.read`, `meetings.write` (all roles, within visibility); `booking-pages.manage` own page (all), team pages (Owner, Admin, Manager) |
| BR-CAL-010 | **Locked workspace** (Billing): booking pages show "not taking bookings", as they do while a page is not published or nobody can take its bookings. Visitor links show the meeting and change nothing |

### Calendar sync

| Topic | Built as |
|---|---|
| Whose | A member links their own calendars, several if they want. Nobody else sees or manages the link here (404). Owners and Admins see the connection in Settings, Integrations (BR-INT-018). The connection ends when its member leaves |
| What is written | Each meeting the member attends that is not over: title, time, place and a link to Folio. Never notes, the customer, the record or attendees. A canceled meeting, or one the member no longer attends, is removed |
| Which side wins | Folio. A change made outside is replaced at the meeting's next change; a deleted event comes back then, while the meeting is ahead |
| What is read | Busy start and end. Folio's own events are left out, and times that overlap or touch are joined |
| Who sees busy times | Only the member, as "Busy" in their own calendar `[OPEN: whether colleagues see them too]` |
| When | At once after a change of a meeting, at a provider's notice, and every 15 minutes |
| Provider down | The meeting is saved all the same. The sync tries again after 1 minute, then 2, 4, 8 and 15. Old busy times stay meanwhile |
| Health | `CONNECTING`, `OK`, `DELAYED`, `NEEDS_REAUTH`, `SUSPENDED` |
| Refused event | One meeting the provider does not accept holds up no other. An outdated event of it is removed; it is tried again once it changes, and the link says so |
| Disconnect | Stops at once and deletes the busy times. Events already written stay in the member's calendar `[OPEN: remove them instead]`. Linking the same account again takes them up |

### Booking

| Topic | Built as |
|---|---|
| Pages | One per member and one per team, with 1–10 meeting types. A page is closed, never deleted; a deleted team's page goes with it and its meetings stay |
| Address | `/book/{workspace}/{page}`. The workspace's part is made from its name with its first page and stays when it is renamed. `manage` is never given out |
| Free times | Start every 15 to 30 minutes (the meeting's length, within these) from the start of each stretch of working hours, and end within it. Two meetings share the free time between them: the longer of the two applies |
| Notice, horizon | Notice is kept in hours, 0–336. Both are elapsed time, so a clock change moves neither |
| Linked calendars | Busy times are known 60 days ahead (BR-CAL-005), a horizon may be 90 `[OPEN: limit the horizon to 60 while a calendar is linked]` |
| Questions | Name and email always. Company, phone and topic: not asked, optional or required |
| Whose turn | Of the members who are free, the one whose last booking on the page is longest ago |
| What is made | In one unit of work: the meeting with its host and the visitor, the lead if needed (owned by the host), audit, `meeting-booked` and the email. The lead source is added when a page is published; it cannot be archived while one is |
| Match | An active contact first, then an active lead, by email. Without the leads module no lead is made. The visitor's details are in the notes, which every attendee reads |
| Refused | 400 `BOOKING_REFUSED` for a filled honeypot or a token that is forged, under 3 seconds or over 24 hours old; 409 `BOOKING_CLOSED`. The same form twice is one booking |
| Limits | Booking: 10 a minute per address, 60 per page; 5 an hour per email address, 50 per page, a time that is not free not counted. Moving: 10 an hour per booking `[OPEN: confirm the limits]` |
| Visitor links | Made as the email is written, so the token is only in the email. Each move sends a new one; earlier ones go on working. Left out of the proxy's logs |
| Moving | The same member, length and buffers; needs the page and the type still offered. Canceling needs neither |

Audited: `integration.connected`, `integration.reauthorized` and `integration.disconnected` (Integrations), `meeting.scheduled`, `meeting.rescheduled`, `meeting.updated`, `meeting.completed`, `meeting.no-show`, `meeting.canceled`, `booking-page.published`, `booking-page.updated`, `booking-page.closed`. Notes are recorded as changed, without their text.

## F. Database design

All with `workspace_id`, composite keys and RLS.

| Table | Columns (main) |
|---|---|
| `meetings` | `id`, `title`, `starts_at`, `ends_at`, `time_zone`, `location`, `notes`, `status`, `organizer_membership_id`, `lead_id`, `contact_id`, `deal_id` (at most one), `reminder_minutes`, `remind_at`, `reminder_generation`, `reminder_done_at`, `version`; for a booked one `booking_page_id`, `booking_type_id`, `booking_request_id` (one meeting per form sent), `buffer_before_minutes`, `buffer_after_minutes` |
| `meeting_attendees` | `meeting_id`, `membership_id` or `email` + `name` + `invite_sequence` (customer, at most one) |
| `availability` | `membership_id`, `weekday`, `start_minute`, `end_minute`, `time_zone` |
| `booking_addresses` | `slug`: the workspace's part of its addresses, unique across workspaces |
| `booking_pages` | `id`, `slug`, `public_hash` (SHA-256 of the whole address), `owner_membership_id` or `owner_team_id`, `meeting_types` jsonb, `active`, `version` |
| `booking_links` | `meeting_id`, `token_hash` |
| `calendar_links` | `membership_id`, `connection_id`, `provider`, `address`, `status` (`ACTIVE`, `DISCONNECTED`), `external_calendar_id`, `watch_expires_at`, `last_success_at`, `last_error_at`, `last_error_code`, `failures`, `version`. One per member, provider and address |
| `calendar_events` | `link_id`, `meeting_id`, `external_id`, `meeting_version`: which version of a meeting a linked calendar holds. One per link and meeting |
| `busy_blocks` | `link_id`, `membership_id`, `starts_at`, `ends_at` (no titles) |

Indexes: `meetings (workspace_id, starts_at, id)`, `meetings (workspace_id, contact_id)` for merges, `meetings (remind_at, id)` for waiting reminders, `busy_blocks (workspace_id, membership_id, starts_at)`, `busy_blocks (ends_at)` for the purge, `meetings (workspace_id, booking_page_id, organizer_membership_id, created_at)` for whose turn it is. A visitor's request names no workspace: the views `booking_page_targets` and `booking_link_targets` return the one row with the asked hash.

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `listMeetings` | GET `/{workspaceId}/meetings?from&to&memberIds&teamId` | `meetings.read` |
| `getMeeting` | GET `/{workspaceId}/meetings/{meetingId}` | `meetings.read` |
| `createMeeting`, `updateMeeting` | POST `/{workspaceId}/meetings`, PATCH `…/{meetingId}` | `meetings.write` |
| `setMeetingOutcome` | POST `/{workspaceId}/meetings/{meetingId}/outcome` | `meetings.write` |
| `getAvailability`, `setAvailability` | GET, PUT `/{workspaceId}/members/me/availability` | Self, with `meetings.read`, `meetings.write` |
| `listCalendarConnections` | GET `/{workspaceId}/calendar-connections` | Own, with `meetings.read` |
| `startCalendarConnection` | POST `/{workspaceId}/calendar-connections/connect` | Own, with `meetings.write` |
| `reauthorizeCalendar` | POST `/{workspaceId}/calendar-connections/{connectionId}/reauthorize` | Own, with `meetings.write` |
| `disconnectCalendar` | POST `/{workspaceId}/calendar-connections/{connectionId}/disconnect` | Own, with `meetings.read` |
| `listBookingPages`, `saveBookingPage` | GET, PUT `/{workspaceId}/booking-pages` | `booking-pages.manage`; a team's: who leads it |
| `getPublicBookingPage` | GET `/public/booking-pages/{workspaceSlug}/{pageSlug}` | Public, B6 |
| `getPublicSlots` | GET `/public/booking-pages/{workspaceSlug}/{pageSlug}/slots?type&from` | Public, B6 |
| `bookSlot` | POST `/public/booking-pages/{workspaceSlug}/{pageSlug}/bookings` | Public, B6 |
| `getBooking`, `getBookingSlots` | GET `/public/bookings/{token}`, `…/slots?from` | Token, B6 |
| `rescheduleBooking`, `cancelBooking` | POST `/public/bookings/{token}/reschedule`, `…/cancel` | Token, B6 |

The pages a visitor opens are `/book/{workspaceSlug}/{pageSlug}` and `/book/manage/{token}` on the web app. One request for free times covers 32 days.

`listMeetings`: `from` and `to` at most 45 days apart, up to 20 `memberIds` or one `teamId`, up to 1,000 meetings (`truncated`). A lost update is 409 `VERSION_CONFLICT` with `details.currentVersion`.

### Input fields

| Operation | Required | Optional |
|---|---|---|
| `createMeeting` | `title`, `startsAt`, `endsAt`, `timeZone` | `attendeeMembershipIds` (the caller), `target`, `location`, `notes`, `reminderMinutes` (15), `inviteCustomer` (needs `target`) |
| `updateMeeting` | `expectedVersion` and one more; `startsAt` and `endsAt` only together | As above without `target`; `inviteCustomer` only `true` |
| `setMeetingOutcome` | `expectedVersion`, `outcome` | |
| `setAvailability` | `timeZone`, `hours` (`weekday`, `startMinute`, `endMinute`) | |
| `startCalendarConnection` | `provider` | |
| `reauthorizeCalendar`, `disconnectCalendar` | `expectedVersion` | |
| `saveBookingPage` | `slug`, `active`, `meetingTypes` (1–10, each `name`, `durationMinutes`, `horizonDays`); `expectedVersion` once the page exists | `teamId`; per type `id`, `bufferBeforeMinutes` (0), `bufferAfterMinutes` (0), `noticeHours` (0), `location`, `questions` |
| `bookSlot` | `token`, `typeId`, `startsAt`, `timeZone`, `firstName`, `lastName`, `email`; the answers the type requires | Other `answers`; `website` (honeypot) |
| `rescheduleBooking` | `startsAt`, `timeZone` | |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| ENG `Activities.meetingFor(tx, actor, meeting)` | Completed meetings on the timeline. The target was checked when it was linked, so an attendee who cannot see it can still complete the meeting |
| CUS `contactAddress`, LEA `leadAddress`, SAL `primaryContactOf` | The invited customer, as the caller sees them |
| LEA `createFromIntegration`, `duplicateLeadIds`, CUS `duplicateContactIds` | Booking creates or links leads |
| ACQ `FormTokens` | The signed time token of a booking page |
| CFG `ensureOption`, kind `option-default` | The lead source "Booking page" |
| INT personal connections (`calendar` capability): `OAuthConnections`, `Disconnections`, `AccessTokens`, `ConnectionHealth`, `Deliveries`, `ConnectionListeners` | Link, reconnect and disconnect; push events, read free/busy. Adapters: [Google](../../integrations/providers/google-calendar.md), [Microsoft](../../integrations/providers/microsoft-calendar.md) |
| NTF `notify`, PLT mail, B6, jobs | Reminders, invitations, public endpoint |
| Entitlements port | Lock state |

Offered: `Calendar.nextMeeting(uow, actor, record)` for record pages and the Assistant (built with its first consumer).
Joined kinds: erasure (`calendar.workspace`), contact merge (`calendar.contact-meetings`), notification subject `meeting`.
Events: `EVT-calendar.customer-mail-requested.v1` (`meetingId`, `kind`, `sequence`; consumer: Calendar's own mail), `EVT-calendar.meeting-booked.v1` (consumers: Automation trigger "A meeting is booked" and the webhook `meeting.booked`, which sends the meeting without its notes).

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-172 | I | Personal calendar contents stored in Folio | Google: free/busy scope only. Microsoft: the scope is wider, only times are asked for. Only times stored; deleted after they pass | AC-CAL-006 | Low |
| TM-173 | D | Bots fill booking pages | B6 limits, honeypot, time token | AC-CAL-009 | Medium |
| TM-174 | T | Two visitors book one slot | Lock and recheck in one unit of work | AC-CAL-008 | Low |
| TM-175 | I | Booking page leaks other members' schedules | Only free slots of the page's owners are returned, never titles | AC-CAL-007 | Low |

## J. UI

Mockups: [calendar.html](../../../design/mockups/calendar.html) (week view, meeting dialog, outcome), [booking-public.html](../../../design/mockups/booking-public.html) (visitor picks a slot, confirmation). Linked calendars are in the "Connected calendars" tab. Booking page settings live in the "Booking pages" tab.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-CAL-001 | Unit | Slot calculation: hours, busy blocks, buffers, notice, horizon, time zones and DST |
| TC-CAL-002 | Integration | Meetings: validation, visibility, states, activity logging once, reminders |
| TC-CAL-003 | Unit; Integration | Calendar sync with fake providers: push, free/busy only, retries, disconnect |
| TC-CAL-004 | Integration | Booking: public guard, concurrency, lead matching, visitor links, locked workspace |
| TC-CAL-005 | Browser; the view arithmetic as unit tests | Calendar views, meeting dialog, booking flow, 390 and 1440 px, keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-CAL-001 to AC-CAL-014.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M26-C01 | Meetings, views, reminders, outcomes, working hours | AC-CAL-001–005, 013 | M25 done |
| M26-C02 | Google and Microsoft calendar adapters, free/busy, push | AC-CAL-006, 014 | M26-C01; verification notes |
| M26-C03 | Booking pages, public slots and booking, visitor links | AC-CAL-007–012 | M26-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: Google's and Microsoft's app review for calendars, and Microsoft's wide permission ([notes](../../integrations/providers/microsoft-calendar.md)); whether invitations to customers go from the member's own calendar or from Folio's mail (built as proposed: Folio's mail with ICS). The first blocks customers connecting a calendar, not the build.

**M26-C01 is built**, checked by unit tests only so far: the integration and browser parts of TC-CAL-002 and TC-CAL-005 still have to be written and run. **M26-C03 is built**, checked by unit tests only: the database side of TC-CAL-004 (two visitors at once, matching, links, a locked workspace) and the browser side of TC-CAL-005 still have to be written and run.

**M26-C02 is built** against the providers' documentation, with unit tests and fakes only. No real account was used, and the integration part of TC-CAL-003 still has to be written. The providers stay off until the server has their credentials.
