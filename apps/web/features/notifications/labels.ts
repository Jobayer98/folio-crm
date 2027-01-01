import type { NotificationItem, NotificationKind } from "./api";

/** The preference rows, in the order the page lists them. */
export const preferenceLabels: Record<NotificationKind, string> = {
  LEAD_ASSIGNED: "A lead is given to me",
  DEAL_ASSIGNED: "A deal is given to me",
  TASK_ASSIGNED: "A task is assigned to me",
  IMPORT_FINISHED: "My import has finished",
  EXPORT_READY: "My export is ready",
  INTEGRATION_ATTENTION: "An integration needs attention",
  CONVERSATION_ASSIGNED: "A conversation is assigned to me",
  CONVERSATION_REPLY: "A conversation assigned to me gets a reply",
  AUTOMATION_NOTICE: "An automation rule has a message for me",
  AUTOMATION_PAUSED: "An automation rule has paused itself",
  QUOTE_STATUS_CHANGED: "A quote for my deal is accepted, declined or expires",
  MEETING_REMINDER: "A meeting I take part in is about to start",
  SLA_WARNING: "A ticket of mine or my team is close to missing a target",
  SLA_BREACHED: "A ticket of mine or my team misses a target",
};

/** Who caused it, as a sentence starts: a member's name, or what acted for them. */
export function actorLabel(actor: NotificationItem["actor"]) {
  if (actor.kind === "MEMBER") return actor.name ?? "A former member";
  if (actor.kind === "INTEGRATION") return "An integration";
  if (actor.kind === "AUTOMATION") return "An automation";
  return "Folio";
}

const plural: Record<string, string> = {
  lead: "leads",
  deal: "deals",
  task: "tasks",
};

/** The sentence around the subject's link: what comes before it and after it. */
export function sentence(item: NotificationItem): {
  actor: string | null;
  before: string;
  after: string;
} {
  const many = item.itemCount > 1 ? `${item.itemCount.toLocaleString()} ${plural[item.subject.type] ?? "records"}, including ` : null;
  switch (item.kind) {
    case "LEAD_ASSIGNED":
      return {
        actor: actorLabel(item.actor),
        before: many ? `gave you ${many}` : "gave you the lead ",
        after: "",
      };
    case "DEAL_ASSIGNED":
      return {
        actor: actorLabel(item.actor),
        before: many ? `gave you ${many}` : "gave you the deal ",
        after: "",
      };
    case "TASK_ASSIGNED":
      return {
        actor: actorLabel(item.actor),
        before: many ? `assigned you ${many}` : "assigned you the task ",
        after: "",
      };
    case "IMPORT_FINISHED":
      return { actor: null, before: "Your import ", after: " has finished" };
    case "EXPORT_READY":
      return {
        actor: null,
        before: "Your export ",
        after: " is ready to download",
      };
    case "INTEGRATION_ATTENTION":
      if (item.subject.type === "webhook") return { actor: null, before: "The webhook to ", after: " was paused after repeated failures" };
      return {
        actor: null,
        before: "",
        after: " needs attention: leads from it may not be arriving",
      };
    case "CONVERSATION_ASSIGNED":
      return { actor: actorLabel(item.actor), before: "assigned you the conversation ", after: "" };
    case "CONVERSATION_REPLY":
      return { actor: null, before: "A new reply in ", after: "" };
    case "AUTOMATION_NOTICE":
      return { actor: null, before: "", after: "" };
    case "AUTOMATION_PAUSED":
      return { actor: null, before: "The automation rule ", after: " has paused itself" };
    case "QUOTE_STATUS_CHANGED":
      return { actor: null, before: "Quote ", after: "" };
    case "MEETING_REMINDER":
      return { actor: null, before: "Reminder: your meeting ", after: "" };
    case "SLA_WARNING":
      return { actor: null, before: "Ticket ", after: " is close to missing a target" };
    case "SLA_BREACHED":
      return { actor: null, before: "Ticket ", after: " has missed a target" };
  }
}

const relative = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** "Just now", "5 minutes ago", "3 hours ago"; older than a day, the date in the workspace's zone. */
export function when(iso: string, now: number, formatDate: (iso: string) => string) {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute");
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), "hour");
  return formatDate(iso);
}
