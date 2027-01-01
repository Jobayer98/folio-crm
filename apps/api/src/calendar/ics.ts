// A meeting as an iCalendar file (RFC 5545) for the customer's email.

export interface IcsMeeting {
  id: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  location: string | null;
  canceled: boolean;
  /** Rises with every later email, so a calendar program keeps the newest. */
  sequence: number;
  changedAt: Date;
}

const utc = (instant: Date) => `${instant.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;

/** Text is one line of the file: what has a meaning there is escaped, so a title cannot add a line of its own. */
const text = (value: string) => value.replace(/[\\;,]/g, String.raw`\$&`).replace(/\r\n?|\n/g, String.raw`\n`);

const encoder = new TextEncoder();
/** A line is at most 75 bytes; the rest goes on lines that begin with a space. Characters stay whole. */
function fold(line: string): string {
  const lines: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      lines.push(current);
      current = " ";
      bytes = 1;
    }
    current += char;
    bytes += size;
  }
  return [...lines, current].join("\r\n");
}

/**
 * No METHOD and no ORGANIZER: Folio cannot read a reply, so the file adds an event to the customer's calendar and asks
 * for no answer.
 */
export function meetingIcs(meeting: IcsMeeting): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Folio CRM//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${meeting.id}`,
    `DTSTAMP:${utc(meeting.changedAt)}`,
    `DTSTART:${utc(meeting.startsAt)}`,
    `DTEND:${utc(meeting.endsAt)}`,
    `SEQUENCE:${meeting.sequence}`,
    `STATUS:${meeting.canceled ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${text(meeting.title)}`,
    ...(meeting.location ? [`LOCATION:${text(meeting.location)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
