"use client";
import { Megaphone, Plus } from "lucide-react";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { LinkButton, PageHeader, Titled } from "../../components/ui";
import { dateTime } from "../../lib/format";
import { Page } from "../shell/public";
import { useAnnouncementActions } from "./actions";
import { type Announcement, PriorityBadge, StatusBadge, audienceText, priorities, statuses } from "./data";

const none = <span className="muted">—</span>;
const at = (time: string | null) => (time ? <span className="nowrap">{dateTime(time)}</span> : none);
const config: TableConfig<Announcement> = {
  label: "Announcements",
  path: "announcements",
  defaultSort: "-start",
  defaultSize: 25,
  search: "Search title or message",
  rowKey: ({ id }) => id,
  rowName: ({ title }) => title,
  rowHref: ({ id }) => `/announcements/${id}`,
  empty: { icon: Megaphone, title: "No announcements yet", text: "A message you publish appears above every page of the CRM, for the businesses you choose." },
  columns: [
    { key: "title", label: "Announcement", sort: "title", render: ({ title, message }) => <div className="announcement-cell"><Titled plain title={title} detail={message} /></div> },
    { key: "priority", label: "Priority", sort: "priority", render: ({ priority }) => <PriorityBadge priority={priority} /> },
    { key: "status", label: "Status", sort: "status", render: (announcement) => <StatusBadge {...announcement} /> },
    { key: "audience", label: "Audience", render: (announcement) => <span className="nowrap">{audienceText(announcement)}</span> },
    { key: "start", label: "From", sort: "start", render: ({ startsAt }) => at(startsAt) },
    { key: "end", label: "Until", sort: "end", render: ({ endsAt }) => at(endsAt) },
  ],
};
const spec = specOf(config, ["status", "priority"]);
const optionsOf = (labels: Record<string, { label: string }>) => Object.entries(labels).map(([value, { label }]) => ({ value, label }));
const filters: Filter[] = [
  { name: "status", label: "Status", options: optionsOf(statuses) },
  { name: "priority", label: "Priority", options: optionsOf(priorities) },
];

/** Folio's messages to the members of the CRM. */
export function AnnouncementsPage() {
  return (
    <Page title="Announcements" permission="content.view">
      <Messages />
    </Page>
  );
}

function Messages() {
  const { manage, menu, dialog } = useAnnouncementActions();
  return (
    <>
      <PageHeader
        title="Announcements"
        description="Messages above every page of the CRM, for the businesses you choose."
        actions={
          manage && (
            <LinkButton icon={Plus} variant="primary" href="/announcements/new">
              New announcement
            </LinkButton>
          )
        }
      />
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
