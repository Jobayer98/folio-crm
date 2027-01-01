"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { formatDueFull } from "../engagement/public";
import { ApiFailure, failureScope } from "../tenancy/public";
import { calendarApi, type Meeting, type Outcome } from "./api";
import { meetingFailure, reminderLabel, statusLabel, statusTone, targetNoun, targetPath } from "./labels";
import { useMeeting, useMeetingCommand } from "./queries";
import { webAddress } from "./web-address";

const outcomeSaid: Record<Outcome, string> = { COMPLETED: "Meeting marked as completed.", NO_SHOW: "Meeting marked as a no-show.", CANCELED: "Meeting canceled." };

/** Completed and no-show, for a meeting that is over. Used in the details and in the list of meetings that wait for it. */
export function OutcomeButtons({ workspaceId, meeting, small, onSaved, onClosed }: {
  workspaceId: string;
  meeting: Meeting;
  small?: boolean;
  onSaved: (message: string) => void;
  /** The meeting was closed elsewhere first: these buttons go, and with them what they could say. */
  onClosed: () => void;
}) {
  // Told from here: the meetings are read again before the command ends, and these buttons may be gone by then.
  const command = useMeetingCommand(workspaceId, async (outcome: Outcome) => {
    try {
      const saved = await calendarApi.setOutcome(workspaceId, meeting, outcome);
      onSaved(outcomeSaid[outcome]);
      return saved;
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "INVALID_TRANSITION") onClosed();
      throw error;
    }
  });
  const failure = command.error && meetingFailure(command.error);
  const button = (outcome: Outcome, label: string, variant: "primary" | "secondary") => (
    <Button
      size={small ? "sm" : "md"}
      variant={variant}
      disabled={command.isPending}
      pending={command.isPending && command.variables === outcome}
      pendingLabel="Saving…"
      aria-label={small ? `${label}: ${meeting.title}` : undefined}
      onClick={() => command.mutate(outcome)}
    >
      {label}
    </Button>
  );
  return (
    <div className="grid gap-2">
      {failure && <ErrorState tone={failure.stale ? "warning" : "danger"} message={failure.message} requestId={failure.requestId} />}
      <div className="flex flex-wrap gap-2">
        {button("COMPLETED", "Completed", small ? "secondary" : "primary")}
        {button("NO_SHOW", "No-show", "secondary")}
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-ink-subtle">{label}</dt>
      <dd className="m-0 min-w-0 text-sm text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** One meeting in full, with what can be done about it now. Also where a reminder's link leads. */
export function MeetingDetails({
  workspaceId,
  meetingId,
  zone,
  now,
  canWrite,
  onClose,
  onEdit,
  onCancel,
  onSaved,
}: {
  workspaceId: string;
  meetingId: string;
  zone: string;
  now: Date;
  canWrite: boolean;
  onClose: () => void;
  onEdit: (meeting: Meeting) => void;
  onCancel: (meeting: Meeting) => void;
  onSaved: (message: string) => void;
}) {
  const query = useMeeting(workspaceId, meetingId);
  const failed = failureScope(query) === "load";
  const meeting = failed ? undefined : query.data;
  const failure = failed ? meetingFailure(query.error) : null;
  const link = meeting?.location ? webAddress(meeting.location) : null;
  const open = canWrite && meeting?.status === "SCHEDULED";
  const [closedByOther, setClosedByOther] = useState(false);
  const over = Boolean(meeting && Date.parse(meeting.endsAt) <= now.getTime());
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent title={meeting?.title ?? "Meeting"} className="w-[min(32rem,calc(100vw-2rem))]"
        // Editing and canceling take over from here, and giving the focus back would take it from them. The calendar
        // does it once all of them are closed.
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {failure ? (
          <ErrorState message={failure.message} requestId={failure.requestId} onRetry={() => void query.refetch()} />
        ) : !meeting ? (
          <div aria-busy="true" className="grid gap-4">
            <LoadingStatus label="Loading meeting" />
            {times(4).map((row) => (
              <div key={row} aria-hidden="true" className="grid gap-1">
                <TextSkeleton line="h-4" className="w-16" />
                <TextSkeleton className={shortWidthAt(row)} />
              </div>
            ))}
          </div>
        ) : (
          <>
            {closedByOther && meeting.status !== "SCHEDULED" && <ErrorState tone="warning" message="This meeting was already completed, missed or canceled. The latest version is shown." />}
            <dl className="m-0 grid gap-4">
              <Fact label="Status">
                <Badge tone={statusTone[meeting.status]}>{statusLabel[meeting.status]}</Badge>
              </Fact>
              <Fact label="When">
                {formatDueFull(meeting.startsAt, zone)}
                <span className="block text-ink-muted">Until {formatDueFull(meeting.endsAt, zone)}</span>
                {meeting.timeZone !== zone && <span className="block text-ink-muted">Planned as {formatDueFull(meeting.startsAt, meeting.timeZone)}</span>}
              </Fact>
              {meeting.location && (
                <Fact label="Location">
                  {link ? (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="text-action hover:underline">
                      {meeting.location}
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  ) : (
                    meeting.location
                  )}
                </Fact>
              )}
              {meeting.target && (
                <Fact label="About">
                  {meeting.targetName === null ? (
                    <span className="text-ink-muted">A {targetNoun[meeting.target.type].toLowerCase()} you don't have access to</span>
                  ) : (
                    <>
                      <Link href={`/w/${workspaceId}/${targetPath[meeting.target.type]}/${meeting.target.id}`} className="record-link">
                        {meeting.targetName}
                      </Link>
                      <span className="text-ink-muted"> ({targetNoun[meeting.target.type].toLowerCase()})</span>
                    </>
                  )}
                </Fact>
              )}
              <Fact label="Team members">
                {meeting.attendees.map((one) => one.name).join(", ")}
                <span className="block text-ink-muted">Planned by {meeting.organizerName}</span>
              </Fact>
              {meeting.customer && (
                <Fact label="Customer invited by email">
                  {meeting.customer.name && `${meeting.customer.name}, `}
                  {meeting.customer.email ?? <span className="text-ink-muted">A contact you don't have access to</span>}
                </Fact>
              )}
              {meeting.status === "SCHEDULED" && !over && <Fact label="Reminder">{reminderLabel(meeting.reminderMinutes)}</Fact>}
              {meeting.notes && (
                <Fact label="Notes">
                  <span className="whitespace-pre-wrap">{meeting.notes}</span>
                </Fact>
              )}
            </dl>
            {open && over && (
              <section aria-labelledby="meeting-outcome" className="grid gap-3 rounded-control border border-border-subtle bg-surface-subtle p-4">
                <h3 id="meeting-outcome" className="m-0 text-sm font-semibold text-ink">
                  How did it go?
                </h3>
                {meeting.target && <p className="m-0 text-sm text-ink-muted">A completed meeting is logged on the {targetNoun[meeting.target.type].toLowerCase()}.</p>}
                <OutcomeButtons workspaceId={workspaceId} meeting={meeting} onSaved={onSaved} onClosed={() => setClosedByOther(true)} />
              </section>
            )}
            {open && (
              <DialogFooter>
                <Button variant="ghost" onClick={() => onCancel(meeting)}>
                  Cancel meeting…
                </Button>
                <Button onClick={() => onEdit(meeting)}>Edit</Button>
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
