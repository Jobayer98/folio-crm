"use client";
import type { ActivityTargetType } from "@folio/contracts/engagement";
import { Building2, Clock, Flag, Inbox, KanbanSquare, UserRound, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { Checkbox } from "../../components/ui/checkbox";
import { cn } from "../../lib/cn";
import type { Reminder, Task } from "./api";
import { formatDue, formatInZone, formatReminder } from "./time";

export const recordIcon: Record<ActivityTargetType, LucideIcon> = { lead: Inbox, contact: UserRound, company: Building2, deal: KanbanSquare };
const recordPath: Record<ActivityTargetType, string> = { lead: "leads", contact: "contacts", company: "companies", deal: "deals" };

/** The current time, refreshed every 30 seconds, so a task turns Overdue and moves between groups while the page is open. */
export function useNow() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

/** A Pending task whose due time has passed (BR-ENG-015). Never stored, so it is worked out against the clock. */
export const isOverdue = (task: Task, now: Date) => task.status === "PENDING" && Date.parse(task.dueAt) < now.getTime();

const dayFormat = new Map<string, Intl.DateTimeFormat>();
/** "2 Dec" in the workspace zone, for when a task was finished. */
function finishedDay(iso: string, zone: string) {
  let format = dayFormat.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short" });
    dayFormat.set(zone, format);
  }
  return format.format(new Date(iso));
}

/** The complete checkbox: ticking completes a Pending task; unticking reopens a Completed one. */
export function TaskCheck({ task, disabled, onComplete, onReopen }: { task: Task; disabled?: boolean; onComplete: () => void; onReopen: () => void }) {
  const done = task.status === "COMPLETED";
  return (
    <Checkbox
      checked={done}
      disabled={disabled || task.status === "CANCELLED"}
      aria-label={`${done ? "Reopen" : "Complete"}: ${task.title}`}
      onCheckedChange={(checked) => (checked ? onComplete() : onReopen())}
      className="mt-0.5 size-4.5 max-md:size-5"
    />
  );
}

/** When the task is due, or when it was finished; an Overdue badge (colour and text) when it is late. */
export function TaskWhen({ task, zone, now, today }: { task: Task; zone: string; now: Date; today?: boolean }) {
  if (task.status === "COMPLETED" && task.completedAt) {
    return <span className="tabular-nums">Completed {finishedDay(task.completedAt, zone)}</span>;
  }
  if (task.status === "CANCELLED" && task.cancelledAt) {
    return <span className="tabular-nums">Cancelled {finishedDay(task.cancelledAt, zone)}</span>;
  }
  return (
    <>
      {isOverdue(task, now) && (
        <Badge tone="danger">
          <Clock aria-hidden="true" />
          Overdue
        </Badge>
      )}
      <time dateTime={task.dueAt} title={formatInZone(task.dueAt, zone)} className="tabular-nums whitespace-nowrap">
        {formatDue(task.dueAt, zone, Boolean(today))}
      </time>
    </>
  );
}

/** High and Low priorities as badges; Normal, the default, shows nothing. */
export function PriorityBadge({ priority }: { priority: Task["priority"] }) {
  if (priority === "HIGH") {
    return (
      <Badge tone="warning">
        <Flag aria-hidden="true" />
        High
      </Badge>
    );
  }
  if (priority === "LOW") return <Badge tone="outline">Low</Badge>;
  return null;
}

/** A reminder's state as a badge, its time, and why it was not sent when that needs someone's attention. */
export function ReminderLine({ reminder, zone }: { reminder: Reminder; zone: string }) {
  const state = {
    SCHEDULED: <Badge tone="info">Scheduled</Badge>,
    SENT: <Badge tone="success">Sent</Badge>,
    FAILED: <Badge tone="danger">Failed</Badge>,
    CANCELLED: <Badge tone="warning">Not sent</Badge>,
  }[reminder.status];
  const reason =
    reminder.cancelReason === "assignee_inactive"
      ? "The assignee is no longer active."
      : reminder.cancelReason === "target_not_visible"
        ? "The assignee can't see the record."
        : reminder.cancelReason === "workspace_suspended"
          ? "The workspace was suspended when it was due."
          : reminder.status === "FAILED"
            ? "The email could not be delivered."
            : null;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      {state}
      <time dateTime={reminder.remindAt} className="tabular-nums">
        {formatReminder(reminder.remindAt, zone)}
      </time>
      {reason && <span className="basis-full text-meta text-ink-subtle">{reason}</span>}
    </li>
  );
}

/** The task's record as a quiet link with its kind's icon, or a plain note when the viewer can no longer see it. */
export function TaskTarget({ workspaceId, task, className, plain }: { workspaceId: string; task: Task; className?: string; plain?: boolean }) {
  const Icon = recordIcon[task.target.type];
  if (task.targetName === null) {
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-1 text-ink-subtle", className)}>
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />A record you can't open
      </span>
    );
  }
  const href = `/w/${workspaceId}/${recordPath[task.target.type]}/${task.target.id}`;
  // A plain link (underlined, no icon) where the record is named in a sentence, as in the details panel.
  if (plain) return <Link href={href} className={cn("[overflow-wrap:anywhere]", className)}>{task.targetName || "Unnamed record"}</Link>;
  return (
    <Link
      href={href}
      className={cn("inline-flex min-w-0 items-center gap-1 text-ink-muted no-underline hover:text-ink hover:underline", className)}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{task.targetName || "Unnamed record"}</span>
    </Link>
  );
}
