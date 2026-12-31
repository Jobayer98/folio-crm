import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { meetingAttendees, meetings } from "@folio/database/schema/calendar";
import { and, eq, isNotNull } from "drizzle-orm";
import { formatDue } from "../engagement/public.js";
import { EventHandlers, FeatureAccess, SystemEmails, defineSystemEmail, type MailMessage, type StoredEvent, type Transaction } from "../platform/public.js";
import { workspaceNames, workspaceSettings } from "../tenancy/public.js";
import { customerMailEvent, customerMailKinds, type CustomerMailKind } from "./events.js";
import { meetingIcs } from "./ics.js";

const variables = {
  "workspace.name": { about: "The business that plans the meeting.", sample: "Northwind Studio", required: true },
  "meeting.title": { about: "The meeting's title.", sample: "Quote walkthrough", required: true },
  "meeting.time": { about: "When it starts, in the time zone it was planned in.", sample: "Tue 12 Jan 2027, 9:00 AM EST", required: true },
  "meeting.place": { about: "The address or link, or that none was given.", sample: "12 Mill Lane, Leeds" },
} as const;

/** Notes, attendees and links into Folio have no variable here: the customer never gets them. */
export const invitationEmail = defineSystemEmail({
  key: "meeting-invitation", name: "Meeting invitation", category: "INVITATIONS", description: "To a customer invited to a meeting, with a calendar file.",
  variables,
  subject: "Meeting with {{workspace.name}}: {{meeting.title}}",
  body: `{{workspace.name}} invites you to a meeting.

{{meeting.title}}

When: {{meeting.time}}

Where: {{meeting.place}}

The attached file adds it to your calendar.`,
});
export const changedEmail = defineSystemEmail({
  key: "meeting-changed", name: "Meeting changed", category: "INVITATIONS", description: "To an invited customer when the title, time or place of the meeting changes.",
  variables,
  subject: "Changed: {{meeting.title}} with {{workspace.name}}",
  body: `{{workspace.name}} changed your meeting. These are the details now.

{{meeting.title}}

When: {{meeting.time}}

Where: {{meeting.place}}

The attached file updates it in your calendar.`,
});
export const canceledEmail = defineSystemEmail({
  key: "meeting-canceled", name: "Meeting canceled", category: "INVITATIONS", description: "To an invited customer when the meeting is canceled.",
  variables: { "workspace.name": variables["workspace.name"], "meeting.title": variables["meeting.title"], "meeting.time": variables["meeting.time"] },
  subject: "Canceled: {{meeting.title}} with {{workspace.name}}",
  body: `{{workspace.name}} canceled your meeting.

{{meeting.title}}

It was planned for {{meeting.time}}.

The attached file marks it as canceled in your calendar.`,
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The event's payload, or null when it is not one this version writes. */
export function readCustomerMail(payload: unknown): { meetingId: string; kind: CustomerMailKind; sequence: number } | null {
  const { meetingId, kind, sequence } = (payload ?? {}) as Record<string, unknown>;
  if (typeof meetingId !== "string" || !uuid.test(meetingId)) return null;
  if (!customerMailKinds.includes(kind as CustomerMailKind) || !Number.isInteger(sequence)) return null;
  return { meetingId, kind: kind as CustomerMailKind, sequence: sequence as number };
}

/** Emails invited customers from Folio's own address, with the meeting as a calendar file. Runs in the worker. */
@Injectable()
export class InvitationMail implements OnModuleInit {
  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(SystemEmails) private readonly emails: SystemEmails,
  ) {}

  onModuleInit() {
    for (const email of [invitationEmail, changedEmail, canceledEmail]) this.emails.register(email);
    this.handlers.register({ name: "calendar.customer-email", ...customerMailEvent, prepare: (tx, event) => this.prepare(tx, event) });
  }

  /** Null when a newer email follows, or the business is closed or without its calendar. The meeting is read as it is now. */
  private async prepare(tx: Transaction, event: StoredEvent): Promise<MailMessage | null> {
    const mail = readCustomerMail(event.payload);
    const workspaceId = event.workspaceId;
    if (!mail || !workspaceId) return null;
    const settings = await workspaceSettings(tx, workspaceId);
    if (settings.status !== "ACTIVE" || settings.suspended || !(await this.access.isOpen(workspaceId, "calendar", tx))) return null;
    const [row] = await tx
      .select({ meeting: meetings, email: meetingAttendees.email, sequence: meetingAttendees.inviteSequence })
      .from(meetings)
      .innerJoin(meetingAttendees, and(eq(meetingAttendees.workspaceId, meetings.workspaceId), eq(meetingAttendees.meetingId, meetings.id), isNotNull(meetingAttendees.email)))
      .where(and(eq(meetings.workspaceId, workspaceId), eq(meetings.id, mail.meetingId)));
    if (!row?.email || row.sequence !== mail.sequence) return null;
    const { meeting } = row;
    const values = {
      "workspace.name": (await workspaceNames(tx, [workspaceId])).get(workspaceId) ?? "A business",
      "meeting.title": meeting.title,
      "meeting.time": formatDue(meeting.startsAt, meeting.timeZone),
    };
    const placed = { ...values, "meeting.place": meeting.location ?? "No place given" };
    const text =
      mail.kind === "CANCELED"
        ? await this.emails.compose(tx, canceledEmail, values)
        : await this.emails.compose(tx, mail.kind === "INVITED" ? invitationEmail : changedEmail, placed);
    const content = meetingIcs({ ...meeting, canceled: meeting.status === "CANCELED", sequence: mail.sequence, changedAt: meeting.updatedAt });
    return { to: row.email, ...text, attachments: [{ filename: "meeting.ics", contentType: "text/calendar; charset=utf-8", content }] };
  }
}
