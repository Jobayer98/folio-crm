"use client";
import { useQuery } from "@tanstack/react-query";
import { CircleCheck, CircleX, Hourglass, OctagonX, Play, Plus, RotateCw } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import type { ComponentProps } from "react";
import { FieldOutline } from "../../components/field-outline";
import { Button, Callout, ErrorState, KeyValues, NotFoundState, PageHeader, Panel, RefreshFailure, Timeline } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { dateTime, milliseconds, relative } from "../../lib/format";
import { Page, PageSkeleton } from "../shell/public";
import { JobStatus, queues, useJobActions } from "./data";

type Detail = Schema["OperatorJob"];
const decoded = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

export function JobPage() {
  const params = useParams<{ queue: string; jobId: string }>();
  const [queue, id] = [decoded(params.queue), decoded(params.jobId)];
  // The dialog stays open with its answer when the job turns out to be gone.
  const { entries, dialog } = useJobActions();
  return (
    <Page title="Job" permission="operations.view" parent={{ label: "Background Jobs", href: "/jobs" }}>
      <JobView queue={queue} id={id} entries={entries} />
      {dialog}
    </Page>
  );
}

function JobView({ queue, id, entries }: { queue: string; id: string; entries: ReturnType<typeof useJobActions>["entries"] }) {
  const query = useQuery({
    queryKey: ["job", queue, id],
    queryFn: ({ signal }) => api<Schema["OperatorJobResponse"]>("GET", `jobs/${encodeURIComponent(queue)}/${encodeURIComponent(id)}`, { signal }),
    // One that is about to change is followed until it has.
    refetchInterval: ({ state }) => (["pending", "running"].includes(state.data?.data.status ?? "") ? 3_000 : false),
  });
  const job = query.data?.data;
  const missing = query.error instanceof ApiFailure && (query.error.status === 404 || query.error.status === 400);
  if (!job || missing) {
    return query.isError ? (
      <div className="panel">
        {missing ? <NotFoundState what="Job" back="/jobs" backLabel="Back to background jobs" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      </div>
    ) : (
      <PageSkeleton />
    );
  }
  return (
    <>
      <PageHeader
        title={job.name}
        badges={<JobStatus status={job.status} />}
        description={`Created ${relative(job.createdAt)} on the queue “${queues[job.queue]}”`}
        actions={entries(job).map(({ label, icon, danger, onSelect }) => (
          <Button key={label} {...(icon && { icon })} variant={danger ? "danger-soft" : "primary"} onClick={onSelect}>
            {label}
          </Button>
        ))}
      />
      {query.isError && <RefreshFailure what="This job" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
      {job.errorCode && (job.status === "failed" || job.status === "dead" || job.status === "delayed") && (
        <Callout tone={job.status === "delayed" ? "warning" : "danger"}>
          <strong>Last error</strong> <span className="mono">{job.errorCode}</span>
        </Callout>
      )}
      <div className="grid cols-main align-start">
        <div className="stack">
          <Panel title="Details">
            <KeyValues
              pairs={[
                ["Job ID", <span key="id" className="mono wrap-anywhere">{job.id}</span>],
                ["Queue", <Link key="queue" href={`/jobs?queue=${job.queue}`}>{queues[job.queue]}</Link>],
                ["Business", job.business ? (job.business.name ?? <span className="mono">{job.business.id}</span>) : "Platform"],
                ["Attempts", `${job.attempts} of ${job.maxAttempts}`],
                ["Created", dateTime(job.createdAt)],
                ...(job.runAt ? ([["Due", dateTime(job.runAt)]] as const) : []),
              ]}
            />
          </Panel>
          <Panel title="Data" description="Names and sizes. Values are shown only for Folio’s own IDs." flush>
            {job.fields ? <FieldOutline fields={job.fields} empty="This job carries no data." /> : <p className="panel-body small muted">A cancelled job keeps no data.</p>}
          </Panel>
        </div>
        <Panel title="Timeline">
          <Timeline items={history(job)} />
        </Panel>
      </div>
    </>
  );
}

type Moment = ComponentProps<typeof Timeline>["items"][number] & { at: string };
function history(job: Detail): Moment[] {
  const moments: Moment[] = [{ key: "created", at: job.createdAt, icon: Plus, title: "Created", meta: dateTime(job.createdAt) }];
  const add = (key: string, at: string | null, moment: Omit<Moment, "key" | "at" | "meta"> & { meta?: string | undefined }) => at && moments.push({ ...moment, key, at, meta: moment.meta ? `${dateTime(at)} · ${moment.meta}` : dateTime(at) });
  add("started", job.startedAt, { icon: Play, tone: "info", title: job.attempts > 1 ? `Attempt ${job.attempts} started` : "Started" });
  const took = job.startedAt && job.finishedAt ? milliseconds(Math.max(0, new Date(job.finishedAt).getTime() - new Date(job.startedAt).getTime())) : undefined;
  if (job.status === "completed") add("finished", job.finishedAt, { icon: CircleCheck, tone: "success", title: "Completed", meta: took });
  if (job.status === "failed") add("finished", job.finishedAt, { icon: CircleX, tone: "danger", title: "Failed", meta: "not repeated by itself" });
  if (job.status === "dead") add("finished", job.finishedAt, { icon: OctagonX, tone: "danger", title: "Failed for good", meta: `all ${job.maxAttempts} attempts used` });
  if (job.status === "delayed") add("due", job.runAt, { icon: Hourglass, tone: "warning", title: "Due" });
  for (const { action, at, by, reason } of job.changes) add(`${action}${at}`, at, action === "cancel" ? { icon: CircleX, title: `Cancelled by ${by}`, meta: reason ?? undefined } : { icon: RotateCw, tone: "info", title: `Retried by ${by}` });
  return moments.sort((a, b) => b.at.localeCompare(a.at));
}
