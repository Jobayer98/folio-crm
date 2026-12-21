# MOD-CAL Calendar: acceptance criteria

Status: Accepted 2026-12-21 (D142, D150).
Authoritative for: `AC-CAL-*`. Tests are in specification §L. Categories as in [Files](../files/acceptance-criteria.md).

| ID | Criterion | REQ | Test | Cat. |
|---|---|---|---|---|
| AC-CAL-001 | Given a meeting with end before start, over 12 hours, 21 attendees or two linked records, then 400 naming the field | 001 | TC-CAL-002 | V, B |
| AC-CAL-002 | Given a meeting linked to a deal, then attendees and members who can see the deal see it; others see only "Busy" in team views | 001, 002 | TC-CAL-002 | A |
| AC-CAL-003 | Given a meeting rescheduled by two members at once, then one save wins and the other gets 409 with the current version | 001 | TC-CAL-002 | C |
| AC-CAL-004 | Given a meeting marked completed, then one `MEETING` activity appears on the linked record; marking again changes nothing | 004 | TC-CAL-002 | S, D |
| AC-CAL-005 | Given a 15-minute reminder, then each member attendee gets one in-app notification 15 minutes before; a canceled meeting sends none | 003 | TC-CAL-002 | S |
| AC-CAL-006 | Given a connected calendar, then Folio meetings appear in it, and Folio stores only busy start and end times, never titles or attendees; after disconnect no new busy times are read | 005 | TC-CAL-003 | S, I |
| AC-CAL-007 | Given a booking page, then slots respect working hours, busy blocks, buffers, minimum notice and horizon across a DST change, and no titles appear | 006, 007 | TC-CAL-001 | S, B |
| AC-CAL-008 | Given two visitors booking the same slot at once, then one gets the meeting and the other 409 `SLOT_TAKEN` | 007 | TC-CAL-004 | C |
| AC-CAL-009 | Given a submission with the honeypot filled, a too-fast time token, or over the B6 limit, then no meeting is created | 007 | TC-CAL-004 | A |
| AC-CAL-010 | Given a visitor whose email matches a contact, then the meeting links that contact; with no match, a lead with source `Booking page` is created | 007 | TC-CAL-004 | S |
| AC-CAL-011 | Given a visitor link, then it reschedules or cancels that meeting only, and stops working when the meeting starts | 008 | TC-CAL-004 | S, X |
| AC-CAL-012 | Given a locked workspace or an inactive page, then the booking page shows it is not taking bookings and posts are refused | 007 | TC-CAL-004 | X |
| AC-CAL-013 | Given the calendar, the meeting dialog and the booking flow, then loading, empty, error and data states render at 390 and 1440 px, keyboard only | 002, 007 | TC-CAL-005 | S |
| AC-CAL-014 | Given the provider is unreachable, then meetings save in Folio, the push is retried, and the calendar link shows its sync health | 005 | TC-CAL-003 | I, R |
