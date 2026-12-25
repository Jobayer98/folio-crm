"use client";
import { useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import { ErrorState, Loading, Panel, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { actionLabel, dateTime } from "../../lib/format";

/** The latest entries of one administrator in the log. Only for those who may read it. */
export function RecentActions({ operatorId, title }: { operatorId: string; title: string }) {
  const query = useQuery({
    queryKey: ["recent-actions", operatorId],
    queryFn: ({ signal }) => api<Schema["OperatorAuditListResponse"]>("GET", `audit?operatorId=${operatorId}&limit=8`, { signal }),
  });
  return (
    <Panel title={title}>
      {query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !query.data ? (
        <Loading>
          {[60, 48, 66].map((width) => (
            <Skeleton key={width} width={`${width}%`} />
          ))}
        </Loading>
      ) : query.data.data.length === 0 ? (
        <State icon={History} title="Nothing yet">
          What administrators do appears here.
        </State>
      ) : (
        <ul className="stack-sm">
          {query.data.data.map((entry) => (
            <li key={entry.id} className="row between small">
              <span className="grow">
                {actionLabel(entry.action)}
                {entry.resource?.label && <span className="muted"> · {entry.resource.label}</span>}
                {entry.result !== "SUCCESS" && <span className="muted"> · {entry.result.toLowerCase()}</span>}
              </span>
              <span className="xsmall muted">{dateTime(entry.occurredAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
