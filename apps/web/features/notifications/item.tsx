"use client";
import { CalendarClock, CirclePause, Download, FileCheck2, FileText, type LucideIcon, Mails, MessageSquareReply, SquareCheckBig, SquareKanban, Timer, TimerOff, TriangleAlert, UserPlus, Zap } from "lucide-react";
import Link from "next/link";
import { cn } from "../../lib/cn";
import { formatDay } from "../engagement/public";
import type { NotificationItem, NotificationKind } from "./api";
import { sentence, when } from "./labels";

const icons: Record<NotificationKind, LucideIcon> = {
  LEAD_ASSIGNED: UserPlus,
  DEAL_ASSIGNED: SquareKanban,
  TASK_ASSIGNED: SquareCheckBig,
  IMPORT_FINISHED: FileCheck2,
  EXPORT_READY: Download,
  INTEGRATION_ATTENTION: TriangleAlert,
  CONVERSATION_ASSIGNED: Mails,
  CONVERSATION_REPLY: MessageSquareReply,
  AUTOMATION_NOTICE: Zap,
  AUTOMATION_PAUSED: CirclePause,
  QUOTE_STATUS_CHANGED: FileText,
  MEETING_REMINDER: CalendarClock,
  SLA_WARNING: Timer,
  SLA_BREACHED: TimerOff,
};

/** One notification: its sentence with the subject as a link, when it happened, and whether it is unread. */
export function NotificationRow({
  item,
  zone,
  now,
  onOpen,
}: {
  item: NotificationItem;
  zone: string;
  now: number;
  /** Called as the subject's link is followed, to mark it read. */
  onOpen: (item: NotificationItem) => void;
}) {
  const Icon = icons[item.kind];
  const parts = sentence(item);
  const unread = item.readAt === null;
  return (
    <li
      className={cn(
        "grid grid-cols-[2rem_minmax(0,1fr)_auto] items-start gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0",
        unread && "bg-action-tint/50",
      )}
    >
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-full bg-surface-muted text-ink-muted">
        <Icon className="size-4" />
      </span>
      <span className="grid min-w-0 gap-0.5">
        <span className="[overflow-wrap:anywhere]">
          {parts.actor && <strong className="font-semibold">{parts.actor} </strong>}
          {parts.before}
          <Link href={item.subject.href} className="record-link" onClick={() => onOpen(item)}>
            {item.subject.title}
          </Link>
          {parts.after}
        </span>
        <span className="text-xs text-ink-subtle">
          <time dateTime={item.createdAt}>{when(item.createdAt, now, (iso) => formatDay(iso, zone))}</time>
        </span>
      </span>
      {unread ? (
        <span className="mt-1.5 flex items-center">
          <span className="sr-only">Unread</span>
          <span aria-hidden="true" className="size-2 rounded-full bg-action" />
        </span>
      ) : (
        <span />
      )}
    </li>
  );
}

/** The browser's zone until the workspace's is known; dates older than a day use it. */
export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
