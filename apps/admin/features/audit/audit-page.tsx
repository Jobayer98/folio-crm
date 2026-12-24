"use client";
import { useQuery } from "@tanstack/react-query";
import { Ban, Check, Lock, ScrollText, X } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Drawer } from "../../components/overlays";
import { Badge, Callout, ErrorState, KeyValues, Loading, NotFoundState, PageHeader, Skeleton } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { actionLabel, dateTime, sentence } from "../../lib/format";
import { Page } from "../shell/public";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";

type Entry = Schema["OperatorAuditSummary"];
const results = { SUCCESS: { label: "Success", tone: "success", icon: Check }, FAILURE: { label: "Failed", tone: "danger", icon: X }, DENIED: { label: "Denied", tone: "warning", icon: Ban } } as const;
const ResultBadge = ({ result }: { result: Entry["result"] }) => {
  const { label, tone, icon } = results[result];
  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
};
const none = <span className="muted">—</span>;

const config: TableConfig<Entry> = {
  label: "Audit log",
  path: "audit",
  exportName: "audit-log",
  defaultSort: "-time",
  defaultSize: 25,
  search: "Search name, ID or IP address",
  dateLabel: "Time",
  rowKey: (entry) => entry.id,
  rowName: (entry) => actionLabel(entry.action),
  empty: { icon: ScrollText, title: "No entries", text: "What administrators do appears here." },
  columns: [
    { key: "time", label: "Time", sort: "time", render: (entry) => <span className="nowrap">{dateTime(entry.occurredAt)}</span> },
    { key: "operator", label: "Administrator", render: (entry) => entry.operator.name },
    { key: "action", label: "Action", render: (entry) => <span className="nowrap">{actionLabel(entry.action)}</span> },
    { key: "resource", label: "Resource", render: (entry) => entry.resource?.label ?? (entry.resource ? sentence(entry.resource.type) : none) },
    { key: "resourceId", label: "Resource ID", hidden: true, render: (entry) => (entry.resource?.id ? <span className="mono">{entry.resource.id}</span> : none) },
    { key: "business", label: "Business", render: (entry) => (entry.businessId ? <span className="mono">{entry.businessId}</span> : none) },
    { key: "result", label: "Result", render: (entry) => <ResultBadge result={entry.result} /> },
    { key: "ip", label: "IP address", hidden: true, render: (entry) => (entry.ip ? <span className="mono">{entry.ip}</span> : none) },
  ],
};
const spec = specOf(config, ["operatorId", "action", "resourceType", "result", "businessId"]);

/** The operator log. Read only: nothing here changes or removes an entry. */
export function AuditPage() {
  return (
    <Page title="Audit Logs" permission="audit.view">
      <AuditLog />
    </Page>
  );
}

function AuditLog() {
  const { entryId } = useParams<{ entryId?: string }>();
  const search = useSearchParams().toString();
  const router = useRouter();
  const kept = search ? `?${search}` : "";
  const choices = useQuery({ queryKey: ["audit-filters"], queryFn: ({ signal }) => api<Schema["OperatorAuditFiltersResponse"]>("GET", "audit-filters", { signal }) });
  const known = choices.data?.data;
  const filters: Filter[] = [
    { name: "operatorId", label: "Administrator", options: (known?.operators ?? []).map(({ id, name }) => ({ value: id, label: name })) },
    { name: "action", label: "Action", options: (known?.actions ?? []).map((action) => ({ value: action, label: actionLabel(action) })) },
    { name: "resourceType", label: "Resource", options: (known?.resourceTypes ?? []).map((type) => ({ value: type, label: sentence(type) })) },
    { name: "result", label: "Result", options: Object.entries(results).map(([value, { label }]) => ({ value, label })) },
  ];
  return (
    <>
      <PageHeader title="Audit Logs" description="Who did what, to which resource, and whether it worked." />
      <Callout tone="neutral" icon={Lock}>
        Entries cannot be edited or removed. Secrets and message content are never recorded.
      </Callout>
      <DataTable config={{ ...config, rowHref: (entry) => `/audit/${entry.id}${kept}` }} spec={spec} filters={filters} />
      <Drawer open={entryId !== undefined} onOpenChange={() => router.push(`/audit${kept}`)} title="Log entry">
        {entryId && <EntryDetails id={entryId} back={`/audit${kept}`} />}
      </Drawer>
    </>
  );
}

function EntryDetails({ id, back }: { id: string; back: string }) {
  const query = useQuery({ queryKey: ["audit-entry", id], queryFn: ({ signal }) => api<Schema["OperatorAuditEntryResponse"]>("GET", `audit/${encodeURIComponent(id)}`, { signal }), staleTime: Number.POSITIVE_INFINITY });
  if (query.isError) {
    const missing = query.error instanceof ApiFailure && (query.error.status === 404 || query.error.status === 400);
    return missing ? <NotFoundState what="Entry" back={back} backLabel="Back to the log" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />;
  }
  if (!query.data) {
    return (
      <Loading>
        <Skeleton width="50%" height={18} />
        {[80, 65, 72, 58, 76].map((width) => (
          <Skeleton key={width} width={`${width}%`} />
        ))}
      </Loading>
    );
  }
  const entry = query.data.data;
  const mono = (value: string | null | undefined) => (value ? <span className="mono">{value}</span> : null);
  return (
    <>
      <div className="stack-sm">
        <h3>{actionLabel(entry.action)}</h3>
        <div className="row-wrap">
          <ResultBadge result={entry.result} />
          <Badge tone="plain" icon={Lock}>
            Read only
          </Badge>
        </div>
      </div>
      <KeyValues
        pairs={[
          ["Time", dateTime(entry.occurredAt)],
          ["Administrator", entry.operator.role ? `${entry.operator.name} (${entry.operator.role})` : entry.operator.name],
          ["Action", mono(entry.action)],
          ["Resource", entry.resource ? `${sentence(entry.resource.type)}${entry.resource.label ? `: ${entry.resource.label}` : ""}` : null],
          ["Resource ID", mono(entry.resource?.id)],
          ["Business", mono(entry.businessId)],
          ["IP address", mono(entry.ip)],
          ["Request ID", mono(entry.requestId)],
          ["Reason", entry.reason ?? "None given"],
        ]}
      />
      <section aria-label="Before and after">
        <div className="section-title">Before and after</div>
        <Changes before={entry.before} after={entry.after} />
      </section>
      {entry.details && (
        <section aria-label="Details">
          <div className="section-title">Details</div>
          <pre className="code">{JSON.stringify(entry.details, null, 2)}</pre>
        </section>
      )}
    </>
  );
}

const text = (value: unknown) => (value === null || value === undefined ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value));
function Changes({ before, after }: { before: Record<string, unknown> | null; after: Record<string, unknown> | null }) {
  const names = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])];
  if (!names.length) return <p className="small muted">This action changed no fields.</p>;
  return (
    <table className="table diff">
      <thead>
        <tr>
          <th scope="col">Field</th>
          <th scope="col">Before</th>
          <th scope="col">After</th>
        </tr>
      </thead>
      <tbody>
        {names.map((name) => (
          <tr key={name} data-changed={text(before?.[name]) !== text(after?.[name])}>
            <th scope="row">{sentence(name.replace(/([a-z])([A-Z])/g, "$1 $2"))}</th>
            <td className="mono">{text(before?.[name])}</td>
            <td className="mono">{text(after?.[name])}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
