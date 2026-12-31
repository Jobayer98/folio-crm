"use client";
import { ArrowRight, Building2, LifeBuoy, UserCheck } from "lucide-react";
import { type MenuEntry, useToast } from "../../components/overlays";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { TicketPriorityBadge, TicketStatusBadge, ticketCategories, ticketPriorities, ticketStatuses } from "../../components/ticket-status";
import { Metrics, PageHeader, RefreshFailure, Titled } from "../../components/ui";
import { failureText } from "../../lib/api";
import { relative } from "../../lib/format";
import { Page, useSession, useTicketOverview } from "../shell/public";
import { type Ticket, useTicketChange } from "./data";
import { SupportTabs } from "./support-tabs";

const config: TableConfig<Ticket> = {
  label: "Tickets",
  path: "tickets",
  defaultSort: "-updated",
  defaultSize: 25,
  search: "Search number, subject, business or person",
  rowKey: ({ id }) => id,
  rowName: ({ number }) => number,
  rowHref: ({ id }) => `/support/${id}`,
  empty: { icon: LifeBuoy, title: "No tickets yet", text: "When a member of a business writes to support from the CRM, the question appears here." },
  columns: [
    { key: "subject", label: "Ticket", sort: "subject", render: ({ subject, number, category }) => <div className="ticket-cell"><Titled plain title={subject} detail={`${number} · ${ticketCategories[category]}`} /></div> },
    { key: "business", label: "Business", sort: "business", render: ({ business, requesterName }) => <div className="ticket-cell"><Titled plain title={business.name} detail={requesterName} /></div> },
    { key: "priority", label: "Priority", sort: "priority", render: ({ priority }) => <TicketPriorityBadge priority={priority} /> },
    { key: "status", label: "Status", sort: "status", render: ({ status }) => <TicketStatusBadge status={status} /> },
    { key: "assignee", label: "Assigned to", sort: "assignee", render: ({ assignee }) => (assignee ? <span className="nowrap">{assignee.name}</span> : <span className="muted">Unassigned</span>) },
    { key: "updated", label: "Updated", sort: "updated", render: ({ updatedAt }) => <span className="nowrap">{relative(updatedAt)}</span> },
  ],
};
const spec = specOf(config, ["status", "priority", "category", "assignee"]);
const optionsOf = (labels: Record<string, { label: string }>) => Object.entries(labels).map(([value, { label }]) => ({ value, label }));

/** Questions of customers to Folio's support. */
export function TicketsPage() {
  return (
    <Page title="Customer Support" permission="support.view">
      <Tickets />
    </Page>
  );
}

function Tickets() {
  const { me, can } = useSession();
  const overview = useTicketOverview();
  const { update } = useTicketChange();
  const toast = useToast();
  const counts = overview.data;
  // Without an answer the figures say so; the notice above offers to ask again.
  const count = (value: number | undefined) => value ?? (overview.isError ? null : undefined);
  const filters: Filter[] = [
    { name: "status", label: "Status", options: optionsOf(ticketStatuses) },
    { name: "priority", label: "Priority", options: optionsOf(ticketPriorities) },
    { name: "category", label: "Topic", options: Object.entries(ticketCategories).map(([value, label]) => ({ value, label })) },
    { name: "assignee", label: "Assigned to", options: [{ value: "none", label: "Unassigned" }, ...(counts?.assignees ?? []).map(({ id, name }) => ({ value: id, label: name }))] },
  ];
  const take = async (ticket: Ticket) => {
    try {
      await update(ticket, { assigneeId: me.id });
      toast("Assigned to you", { detail: `${ticket.number} ${ticket.subject}` });
    } catch (error) {
      toast("Not assigned", { tone: "danger", detail: failureText(error) });
    }
  };
  const rowActions = (ticket: Ticket): MenuEntry[] => [
    { label: "Open ticket", icon: ArrowRight, href: `/support/${ticket.id}` },
    ...(can("support.manage") && ticket.assignee?.id !== me.id ? [{ label: "Assign to me", icon: UserCheck, onSelect: () => void take(ticket) }] : []),
    ...(can("businesses.view") ? [{ label: "View business", icon: Building2, href: `/businesses/${ticket.business.id}` }] : []),
  ];
  return (
    <>
      <PageHeader title="Customer Support" description="Questions from members of the businesses, and the answers they got." />
      <SupportTabs current="/support" />
      {overview.isError && <RefreshFailure what="The counts" error={overview.error} onRetry={() => overview.refetch()} retrying={overview.isFetching} />}
      <Metrics
        label="Tickets now"
        items={[
          { label: "Open", value: count(counts?.open), hint: "Waiting on Folio", href: "/support?status=OPEN" },
          { label: "Waiting on customer", value: count(counts?.pending), href: "/support?status=PENDING" },
          { label: "Unassigned", value: count(counts?.unassigned), hint: "Not solved yet", href: "/support?assignee=none&status=OPEN,PENDING,ON_HOLD" },
          { label: "Urgent", value: count(counts?.urgent), hint: "Not solved yet", href: "/support?priority=URGENT&status=OPEN,PENDING,ON_HOLD" },
        ]}
      />
      <DataTable config={{ ...config, rowActions }} spec={spec} filters={filters} />
    </>
  );
}
