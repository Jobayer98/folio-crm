"use client";
import type { OperatorAnnouncementReach } from "@folio/contracts/operator-console";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CalendarClock, CircleAlert, CircleCheck, Info, Pencil, TimerOff, TriangleAlert, X } from "lucide-react";
import { useCallback } from "react";
import { Badge, Icon } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { plural } from "../../lib/format";

export type Announcement = Schema["OperatorAnnouncement"];
export type AnnouncementDetail = Schema["OperatorAnnouncementDetail"];

export const statuses = {
  DRAFT: { label: "Draft", tone: "neutral", icon: Pencil },
  SCHEDULED: { label: "Scheduled", tone: "info", icon: CalendarClock },
  PUBLISHED: { label: "Published", tone: "success", icon: CircleCheck },
  ARCHIVED: { label: "Archived", tone: "neutral", icon: Archive },
} as const;
export function StatusBadge({ status, ended }: Pick<Announcement, "status" | "ended">) {
  const { label, tone, icon } = ended ? { label: "Ended", tone: "neutral" as const, icon: TimerOff } : statuses[status];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
export const priorities = {
  INFO: { label: "Information", text: "Each member can close it", tone: "info", icon: Info },
  IMPORTANT: { label: "Important", text: "Highlighted, can’t be closed", tone: "warning", icon: CircleAlert },
  CRITICAL: { label: "Critical", text: "Stays until you archive it", tone: "danger", icon: TriangleAlert },
} as const;
export function PriorityBadge({ priority }: Pick<Announcement, "priority">) {
  const { label, tone, icon } = priorities[priority];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
export const audienceText = ({ audience, chosen }: Pick<Announcement, "audience" | "chosen">) => (audience === "ALL" ? "All businesses" : audience === "PLANS" ? plural(chosen, "plan") : plural(chosen, "business", "businesses"));
export const businessesText = (count: number) => plural(count, "business", "businesses");

/** As a member sees it above a page of the CRM. */
export const Banner = ({ title, message, priority }: Pick<Announcement, "title" | "message" | "priority">) => (
  <div className="crm-banner" data-priority={priority}>
    <Icon of={priorities[priority].icon} className="crm-banner-icon" />
    <div className="grow wrap-anywhere">
      <strong>{title.trim() || "Title"}</strong>
      <p className="crm-banner-text">{message.trim() || "Message"}</p>
    </div>
    {priority === "INFO" && <Icon of={X} className="muted" />}
  </div>
);

export const pathOf = (id: string) => `announcements/${encodeURIComponent(id)}`;
export const useAnnouncement = (id: string, enabled = true) =>
  useQuery({ queryKey: ["announcement", id], queryFn: ({ signal }) => api<Schema["OperatorAnnouncementResponse"]>("GET", pathOf(id), { signal }), select: ({ data }) => data, enabled });
export const usePlans = (enabled: boolean) =>
  useQuery({ queryKey: ["announcement-plans"], queryFn: ({ signal }) => api<Schema["OperatorAnnouncementPlanListResponse"]>("GET", "announcement-plans", { signal }), select: ({ data }) => data, enabled });
export const useBusinesses = (search: string, enabled: boolean) =>
  useQuery({
    queryKey: ["announcement-businesses", search],
    queryFn: ({ signal }) => api<Schema["OperatorBusinessListResponse"]>("GET", `businesses?sort=name&status=ACTIVE&limit=8${search && `&search=${encodeURIComponent(search)}`}`, { signal }),
    select: ({ data }) => data,
    enabled,
  });
/** How many active businesses an audience has now; without anyone chosen there is nothing to ask. */
export const useReach = ({ audience, audienceIds }: OperatorAnnouncementReach) =>
  useQuery({
    queryKey: ["announcement-reach", audience, audienceIds.toSorted()],
    queryFn: ({ signal }) => api<Schema["OperatorAnnouncementReachResponse"]>("POST", "announcement-reach", { body: { audience, audienceIds }, signal }),
    select: ({ data }) => data.businesses,
    enabled: audience === "ALL" || audienceIds.length > 0,
    placeholderData: keepPreviousData,
  });

/** Brings everything about announcements up to date after a change. */
export function useRefresh() {
  const client = useQueryClient();
  return useCallback(() => Promise.all(["table", "announcement"].map((name) => client.invalidateQueries({ queryKey: [name] }))), [client]);
}
