import { Blocks, CircleCheck, CircleMinus, Flag, FlaskConical, History, Hourglass, LifeBuoy, type LucideIcon, Package, PowerOff, UserCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import type { Schema } from "../lib/api";
import { dateTime, plural } from "../lib/format";
import { ticketPriorities, ticketStatuses } from "./ticket-status";
import { Badge, Icon, State, Timeline } from "./ui";

export type Availability = Schema["OperatorModule"]["availability"];

export const availabilities = {
  GENERAL: { label: "Generally available", text: "For every business whose plan has it.", tone: "success", icon: CircleCheck },
  BETA: { label: "Beta", text: "Works, and may still change.", tone: "info", icon: FlaskConical },
  PREVIEW: { label: "Preview", text: "An early look for businesses whose plan has it.", tone: "violet", icon: Flag },
  PLANNED: { label: "Planned", text: "Hidden from every business.", tone: "neutral", icon: Hourglass },
} as const;
export function AvailabilityBadge({ availability }: { availability: Availability }) {
  const { label, tone, icon } = availabilities[availability];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}

/** What a flag does in one environment, the global switch included. */
export function FlagBadge({ enabled, stage, prefix = "" }: { enabled: boolean; stage: { enabled: boolean; rollout: number }; prefix?: string }) {
  if (!enabled)
    return (
      <Badge tone="danger" icon={PowerOff}>
        Off everywhere
      </Badge>
    );
  return stage.enabled ? (
    <Badge tone="success" icon={CircleCheck}>
      {prefix}On · {stage.rollout}%
    </Badge>
  ) : (
    <Badge icon={CircleMinus}>{prefix}Off</Badge>
  );
}

const steps: ReadonlyArray<{ icon: LucideIcon; title: string; text: string; href?: string }> = [
  { icon: Blocks, title: "Module availability", text: "Whether Folio offers the module at all.", href: "/modules" },
  { icon: Flag, title: "Feature flag", text: "Whether the feature is released to the business yet.", href: "/flags" },
  { icon: Package, title: "Plan", text: "Whether the plan of the business includes it." },
  { icon: UserCheck, title: "Role in the CRM", text: "Whether this member may use it. Set by the business, not here." },
];

/** The four gates between a feature and the person who uses it (BR-OPS-029). `details` says more where it is known. */
export const AccessChain = ({ details = [] }: { details?: readonly ReactNode[] }) => (
  <ol className="chain" aria-label="What must be true before a member can use a feature">
    {steps.map(({ icon, title, text, href }, index) => (
      <li key={title} className="chain-step">
        <Icon of={icon} />
        <div>
          <div className="medium small">{href ? <Link href={href}>{title}</Link> : title}</div>
          <div className="xsmall muted">{details[index] ?? text}</div>
        </div>
      </li>
    ))}
  </ol>
);

type Entry = Schema["OperatorFeatureHistoryEntry"];

const labelIn = (labels: Record<string, { label: string }>, value: unknown) => labels[String(value)]?.label ?? "?";
function ticketText(before: Entry["before"], after: Entry["after"]): string {
  const parts = [
    after?.status !== undefined && `status ${labelIn(ticketStatuses, before?.status)} → ${labelIn(ticketStatuses, after.status)}`,
    after?.priority !== undefined && `priority ${labelIn(ticketPriorities, before?.priority)} → ${labelIn(ticketPriorities, after.priority)}`,
    after?.assignee !== undefined && (after.assignee ? `assigned to ${after.assignee}` : "taken from its assignee"),
  ].filter((part) => typeof part === "string");
  const text = parts.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
const environmentName = (value: unknown) => (value === "staging" ? "Staging" : "Production");
const availabilityName = (value: unknown) => availabilities[value as Availability]?.label ?? "?";
function changeText({ action, before, after, businessName }: Entry): string {
  const name = businessName ?? "a business that is gone";
  switch (action) {
    case "flag.create":
      return "Flag created";
    case "flag.set-global":
      return after?.enabled ? "Global switch turned on" : "Turned off everywhere";
    case "flag.set-environment":
      return `${environmentName(after?.environment)} turned ${after?.enabled ? "on" : "off"}`;
    case "flag.set-rollout":
      return `${environmentName(after?.environment)} rollout ${before?.rollout}% → ${after?.rollout}%`;
    case "flag.add-target":
      return `${name}: always ${after?.included ? "on" : "off"}`;
    case "flag.remove-target":
      return `${name}: rule removed`;
    case "module.set-availability":
      return `${availabilityName(before?.availability)} → ${availabilityName(after?.availability)}`;
    case "announcement.create":
      return "Draft written";
    case "announcement.update":
      return before?.status === "SCHEDULED" ? "Changed, and back to a draft" : "Draft changed";
    case "announcement.publish":
      return `Published for ${plural(Number(after?.businesses ?? 0), "business", "businesses")}`;
    case "announcement.schedule":
      return `Scheduled for ${typeof after?.startsAt === "string" ? dateTime(after.startsAt) : "later"}`;
    case "announcement.archive":
      return "Archived";
    case "ticket.reply":
      return after?.assignee ? "Answered, and took the ticket" : "Answered";
    case "ticket.note":
      return "Internal note added";
    case "ticket.update":
      return ticketText(before, after);
    default:
      return action;
  }
}
const SHOWN = 50;

export const ChangeHistory = ({ entries, empty }: { entries: readonly Entry[]; empty: string }) =>
  entries.length === 0 ? (
    <State icon={History} title="No changes yet">{empty}</State>
  ) : (
    <div className="stack">
      <Timeline
        items={entries.map((entry) => ({
          key: entry.id,
          icon: entry.action.startsWith("module.") ? Blocks : entry.action.startsWith("ticket.") ? LifeBuoy : Flag,
          title: changeText(entry),
          meta: (
            <>
              {entry.operatorName} · {dateTime(entry.occurredAt)}
              {entry.reason && <span className="block">{entry.reason}</span>}
            </>
          ),
        }))}
      />
      {entries.length === SHOWN && <p className="xsmall muted">The newest {plural(SHOWN, "change")}. Older ones are in the audit log.</p>}
    </div>
  );
