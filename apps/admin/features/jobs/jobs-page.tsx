"use client";
import { Cpu, RotateCw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Button, Callout, Metrics, PageHeader, Panel, RefreshFailure, Skeleton, Titled } from "../../components/ui";
import { failureText } from "../../lib/api";
import { number, relative } from "../../lib/format";
import { Page } from "../shell/public";
import { type Job, JobStatus, jobPath, queues, statuses, useJobActions, useJobCounts, useRefreshJobs } from "./data";

const none = <span className="muted">—</span>;
/** The states a queue counts; cancelled jobs have left it. */
const counted = ["pending", "running", "delayed", "failed", "dead", "completed"] as const;

const config: TableConfig<Job> = {
  label: "Jobs",
  path: "jobs",
  defaultSort: "-created",
  defaultSize: 10,
  search: "Search job, ID or business",
  rowKey: ({ queue, id }) => `${queue}/${id}`,
  rowName: ({ name, id }) => `${name} ${id}`,
  rowHref: (job) => `/jobs/${jobPath(job)}`,
  empty: { icon: Cpu, title: "No jobs", text: "Work that runs outside a request appears here." },
  columns: [
    { key: "name", label: "Job", sort: "name", render: ({ name, id }) => <Titled title={name} detail={id} mono /> },
    { key: "queue", label: "Queue", render: ({ queue }) => <span className="nowrap">{queues[queue]}</span> },
    { key: "business", label: "Business", render: ({ business }) => (business ? <span className="truncate">{business.name ?? business.id}</span> : "Platform") },
    { key: "status", label: "Status", render: ({ status }) => <JobStatus status={status} /> },
    { key: "attempts", label: "Attempts", sort: "attempts", numeric: true, render: ({ attempts, maxAttempts }) => `${attempts} / ${maxAttempts}` },
    { key: "error", label: "Error", render: ({ errorCode }) => (errorCode ? <span className="mono truncate">{errorCode}</span> : none) },
    { key: "created", label: "Created", sort: "created", render: ({ createdAt }) => <span className="nowrap">{relative(createdAt)}</span> },
  ],
};
const spec = specOf(config, ["status", "queue"]);
const filters = [
  { name: "status", label: "Status", options: Object.entries(statuses).map(([value, { label }]) => ({ value, label })) },
  { name: "queue", label: "Queue", options: Object.entries(queues).map(([value, label]) => ({ value, label })) },
];

/** What is queued, what failed, and the two changes that can be made to it. */
export function JobsPage() {
  return (
    <Page title="Background Jobs" permission="operations.view">
      <BackgroundJobs />
    </Page>
  );
}

function BackgroundJobs() {
  const { menu, dialog } = useJobActions();
  const refresh = useRefreshJobs();
  const [refreshing, setRefreshing] = useState(false);
  const query = useJobCounts();
  const rows = query.data?.data.queues;
  const update = () => {
    setRefreshing(true);
    void refresh().finally(() => setRefreshing(false));
  };
  const total = (status: (typeof counted)[number]) => rows?.reduce((sum, row) => sum + row[status], 0);
  return (
    <>
      <PageHeader
        title="Background Jobs"
        description="Work done outside a request: emails, webhooks, reminders, imports and maintenance."
        actions={
          <Button icon={RotateCw} pending={refreshing} pendingLabel="Refreshing…" onClick={update}>
            Refresh
          </Button>
        }
      />
      {query.isError && rows && <RefreshFailure what="The counts" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {query.isError && !rows ? (
        <Callout tone="danger" action={<Button small onClick={() => query.refetch()} pending={query.isFetching}>Try again</Button>}>
          The counts did not load. {failureText(query.error)}
        </Callout>
      ) : (
        <>
          <Metrics label="Jobs by status" items={counted.map((status) => ({ label: statuses[status].label, value: total(status), hint: statuses[status].hint, href: `/jobs?status=${status}` }))} />
          <Panel title="Queues" flush>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, and the keyboard must be able to. */}
            <section className="table-wrap" tabIndex={0} aria-label="Jobs by queue" aria-busy={!rows}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Queue</th>
                    {counted.map((status) => (
                      <th key={status} scope="col" className="col-num">
                        {statuses[status].label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(Object.keys(queues) as Array<keyof typeof queues>).map((queue) => {
                    const row = rows?.find((one) => one.queue === queue);
                    return (
                      <tr key={queue}>
                        <th scope="row">
                          <Link href={`/jobs?queue=${queue}`}>{queues[queue]}</Link>
                        </th>
                        {counted.map((status) => (
                          <td key={status} className={`col-num ${row?.[status] && (status === "dead" || status === "failed") ? "text-danger strong" : ""}`}>
                            {row ? row[status] === 0 ? <span className="muted">0</span> : number(row[status]) : <Skeleton width={24} />}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>
          </Panel>
        </>
      )}
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
