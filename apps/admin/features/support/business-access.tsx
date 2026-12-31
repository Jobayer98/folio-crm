"use client";
import { useQuery } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import Link from "next/link";
import { AccessStateBadge, scopeNames } from "../../components/access-status";
import { ErrorState, Loading, Panel, RefreshFailure, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { date, number } from "../../lib/format";

const LATEST = 5;

/** The newest access requests for one business. For those who may see support. */
export function BusinessAccess({ businessId, name }: { businessId: string; name: string }) {
  const query = useQuery({
    queryKey: ["table", "access-requests", businessId],
    queryFn: ({ signal }) => api<Schema["OperatorAccessRequestListResponse"]>("GET", `access-requests?business=${businessId}&limit=${LATEST}`, { signal }),
  });
  const answer = query.data;
  return (
    <Panel
      title="Support access requests"
      flush
      {...(answer && answer.total > LATEST && { footer: <Link className="small" href={`/support/access?search=${encodeURIComponent(name)}`}>All {number(answer.total)} requests</Link> })}
    >
      {answer && query.isError && (
        <div className="panel-body">
          <RefreshFailure what="The requests" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
        </div>
      )}
      {!answer && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !answer ? (
        <div className="panel-body">
          <Loading>
            {[72, 64].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={18} />
            ))}
          </Loading>
        </div>
      ) : answer.data.length === 0 ? (
        <State icon={KeyRound} title="No access requests">
          Nobody at Folio asked to look inside this business.
        </State>
      ) : (
        <ul className="list">
          {answer.data.map(({ id, number: name, scopes, state, requestedBy, createdAt }) => (
            <li key={id}>
              <Link className="row-link" href={`/support/access/${id}`}>
                <span className="grow">
                  <span className="medium">{name}</span>
                  <span className="xsmall muted block">
                    {scopeNames(scopes)} · {requestedBy}, {date(createdAt)}
                  </span>
                </span>
                <AccessStateBadge state={state} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
