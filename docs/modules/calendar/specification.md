# MOD-CAL Calendar: specification

Status: Proposed 2026-12-21 (D142, expansion batch D138). Not approved; nothing here may be built before it is.
Purpose: plan meetings with customers, see them in one calendar, and let customers book a time themselves.
Depends on: [Engagement](../engagement/specification.md), [Integrations](../integrations/specification.md), [Notifications](../notifications/specification.md), [Acquisition](../acquisition/specification.md), Platform B6, decisions D113, D138, D142.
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
| Owned data | `meetings`, `meeting_attendees`, `availability`, `booking_pages`, `calendar_links`, `busy_blocks` |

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
| BR-CAL-001 | **Meeting**: title 1–200, start before end, length 5 minutes to 12 hours, IANA time zone, location ≤ 500 (text or URL), notes ≤ 5,000, 1–20 member attendees, at most one linked record. The organizer is the creator |
| BR-CAL-002 | **Visibility**: a meeting is seen by its attendees and by members who can see its linked record. Others see the slot as "Busy" in team views |
| BR-CAL-003 | **States**: `SCHEDULED → COMPLETED`, `SCHEDULED → NO_SHOW`, `SCHEDULED → CANCELED`. Only `COMPLETED` logs an activity, once, through Engagement's public call |
| BR-CAL-004 | **Reminders**: 15 minutes before (member may choose 0, 5, 15, 30, 60). Sent as in-app notifications by job |
| BR-CAL-005 | **Calendar sync**: Integrations connection with the `calendar` capability, scope limited to free/busy read and writing events Folio created. Folio stores only busy start and end (`busy_blocks`), refreshed every 15 minutes and on push notice, kept 60 days ahead and deleted after they pass |
| BR-CAL-006 | **Booking page**: slug unique per workspace; meeting types (name, length 15–240 min, buffer before and after 0–60, minimum notice 0–14 days, horizon 1–90 days, questions from a closed field list); owner is one member or a team (round robin among available members) |
| BR-CAL-007 | **Booking**: public, through the B6 guard, honeypot and signed time token like forms; the slot is rechecked and reserved under a lock in the booking's unit of work, so two visitors never get one slot (409 `SLOT_TAKEN`). The visitor's email matches an existing contact or lead; otherwise a lead is created with source `Booking page` |
| BR-CAL-008 | **Visitor links**: reschedule and cancel tokens are random, stored as hashes, valid until the meeting starts |
| BR-CAL-009 | **Permissions**: `meetings.read`, `meetings.write` (all roles, within visibility); `booking-pages.manage` own page (all), team pages (Owner, Admin, Manager) |
| BR-CAL-010 | **Locked workspace** (Billing): booking pages show "not taking bookings" |

Audited: `meeting.scheduled`, `meeting.rescheduled`, `meeting.canceled`, `booking-page.published`.

## F. Database design

All with `workspace_id`, composite keys and RLS.

| Table | Columns (main) |
|---|---|
| `meetings` | `id`, `title`, `starts_at`, `ends_at`, `time_zone`, `location`, `notes`, `status`, `organizer_membership_id`, `linked_type`, `linked_id`, `booking_page_id`, `external_ids` jsonb, `version` |
| `meeting_attendees` | `meeting_id`, `membership_id` or `email` + `name` (customer), `response` |
| `availability` | `membership_id`, `weekday`, `start_minute`, `end_minute`, `time_zone` |
| `booking_pages` | `id`, `slug`, `owner_type` (`MEMBER`, `TEAM`), `owner_id`, `meeting_types` jsonb, `active` |
| `calendar_links` | `membership_id`, `connection_id`, `sync_cursor`, `status` |
| `busy_blocks` | `membership_id`, `starts_at`, `ends_at` (no titles) |

Indexes: `meetings (workspace_id, starts_at)`, `busy_blocks (membership_id, starts_at)`.

## G. API

| Operation ID | Method and path | Permission |
|---|---|---|
| `listMeetings` | GET `/{workspaceId}/meetings?from&to&memberIds&teamId` | `meetings.read` |
| `createMeeting`, `updateMeeting`, `setMeetingOutcome` | POST, PATCH `/{workspaceId}/meetings…` | `meetings.write` |
| `getAvailability`, `setAvailability` | GET, PUT `/{workspaceId}/members/me/availability` | Self |
| `connectCalendar` | via Integrations connect flow, capability `calendar` | Self |
| `listBookingPages`, `saveBookingPage` | GET, PUT `/{workspaceId}/booking-pages…` | `booking-pages.manage` |
| `getPublicSlots` | GET `/book/{workspaceSlug}/{pageSlug}/slots?type&from` | Public, B6 |
| `bookSlot` | POST `/book/{workspaceSlug}/{pageSlug}` | Public, B6 |
| `rescheduleBooking`, `cancelBooking` | POST `/book/manage/{token}` | Token |

## H. Cross-module contracts

| Used | Purpose |
|---|---|
| ENG `logActivity(uow, principal, MEETING, record)` | Completed meetings on the timeline |
| LEA `createFromCapture`, CUS/LEA `findByEmail`, `assertVisible` | Booking creates or links leads; visibility |
| INT connections (`calendar` capability) and adapters for Google Calendar and Microsoft Graph | Push events, read free/busy; each adapter after a verification note |
| NTF `notify`, PLT mail, B6, jobs | Reminders, invitations, public endpoint |
| Entitlements port | Lock state |

Offered: `Calendar.nextMeeting(uow, actor, record)` for record pages and the Assistant.
Events: `EVT-calendar.meeting-booked.v1` (consumer: Automation trigger "A meeting is booked").

## I. Security

| ID | STRIDE | Threat | Mitigation | Verified by | Residual |
|---|---|---|---|---|---|
| TM-172 | I | Personal calendar contents stored in Folio | Free/busy scope only; only times stored; deleted after they pass | AC-CAL-006 | Low |
| TM-173 | D | Bots fill booking pages | B6 limits, honeypot, time token | AC-CAL-009 | Medium |
| TM-174 | T | Two visitors book one slot | Lock and recheck in one unit of work | AC-CAL-008 | Low |
| TM-175 | I | Booking page leaks other members' schedules | Only free slots of the page's owners are returned, never titles | AC-CAL-007 | Low |

## J. UI

Mockups: [calendar.html](../../../design/mockups/calendar.html) (week view, meeting dialog, outcome), [booking-public.html](../../../design/mockups/booking-public.html) (visitor picks a slot, confirmation). Booking page settings live in the calendar page's "Booking pages" tab.

## L. Tests

| ID | Level | Covers |
|---|---|---|
| TC-CAL-001 | Unit | Slot calculation: hours, busy blocks, buffers, notice, horizon, time zones and DST |
| TC-CAL-002 | Integration | Meetings: validation, visibility, states, activity logging once, reminders |
| TC-CAL-003 | Integration | Calendar sync with fake providers: push, free/busy only, cursor, disconnect |
| TC-CAL-004 | Integration | Booking: public guard, concurrency, lead matching, visitor links, locked workspace |
| TC-CAL-005 | Browser | Calendar views, meeting dialog, booking flow, 390 and 1440 px, keyboard |

## D. Acceptance criteria

[acceptance-criteria.md](acceptance-criteria.md): AC-CAL-001 to AC-CAL-014.

## M. Plan

| Chore | Scope | Criteria | Needs |
|---|---|---|---|
| M26-C01 | Meetings, views, reminders, outcomes, working hours | AC-CAL-001–005, 013 | M25 done |
| M26-C02 | Google and Microsoft calendar adapters, free/busy, push | AC-CAL-006, 014 | M26-C01; verification notes |
| M26-C03 | Booking pages, public slots and booking, visitor links | AC-CAL-007–012 | M26-C02 |

## N. Readiness

**Proposed.** `[OPEN]`: Google and Microsoft calendar verification notes (scopes, app review); whether invitations to customers go from the member's own calendar or from Folio's mail (proposed: Folio's mail with ICS). Block M26-C02.
