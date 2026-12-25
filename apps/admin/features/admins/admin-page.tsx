"use client";
import { useQuery } from "@tanstack/react-query";
import { MonitorOff } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Avatar, Badge, Button, Callout, ErrorState, KeyValues, LinkButton, Loading, NotFoundState, PageHeader, Panel, Skeleton, State } from "../../components/ui";
import { type Schema, api, isMissing } from "../../lib/api";
import { date, dateTime, deviceName, plural, relative } from "../../lib/format";
import { RecentActions } from "../audit/public";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { EndSessionDialog, outranks, useAdminActions } from "./actions";
import { CodeBadge, StatusBadges, lastActive } from "./data";
import { permissionAreas } from "./permissions";

type Detail = Schema["Operator"];

/** One administrator: who they are, what they may do, where they are signed in and what they did last. */
export function AdminPage() {
  const { operatorId } = useParams<{ operatorId: string }>();
  const { can } = useSession();
  const query = useQuery({
    queryKey: ["operator", operatorId],
    queryFn: ({ signal }) => api<Schema["OperatorResponse"]>("GET", `operators/${encodeURIComponent(operatorId)}`, { signal }),
    enabled: can("admins.view"),
  });
  const admin = query.data?.data;
  return (
    <Page title={admin?.name ?? "Administrator"} permission="admins.view" parent={{ label: "Administrators & Roles", href: "/admins" }}>
      {admin ? (
        <Details admin={admin} />
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Administrator" back="/admins" backLabel="Back to administrators" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Details({ admin }: { admin: Detail }) {
  const { me, can } = useSession();
  const { entries, dialog } = useAdminActions();
  const self = admin.id === me.id;
  const areas = permissionAreas.filter(({ items }) => items.some(({ key }) => admin.permissions.includes(key)));
  return (
    <>
      <PageHeader
        title={admin.name}
        description={admin.email}
        leading={<Avatar name={admin.name} size="lg" />}
        badges={<StatusBadges admin={admin} />}
        actions={
          self ? (
            <LinkButton href="/account">My profile</LinkButton>
          ) : (
            entries(admin).map(({ label, icon, danger, onSelect }) => (
              <Button key={label} {...(icon && { icon })} {...(danger && { variant: "danger-soft" as const })} onClick={onSelect}>
                {label}
              </Button>
            ))
          )
        }
      />
      {self && can("admins.manage") && <Callout tone="neutral">You cannot change your own role or status. Another administrator does that.</Callout>}
      {!self && can("admins.manage") && outranks(admin, me) && <Callout tone="neutral">Only a Super Admin can suspend a Super Admin, change their role or reset their code.</Callout>}
      <div className="grid cols-main align-start">
        <div className="stack">
          <OpenSessions admin={admin} />
          {can("audit.view") && <RecentActions operatorId={admin.id} title="Recent actions" />}
        </div>
        <div className="stack">
          <Panel title="Profile">
            <KeyValues
              pairs={[
                ["Role", <Link key="role" href={`/admins/roles/${admin.role.id}`}>{admin.role.name}</Link>],
                ["Job title", admin.jobTitle],
                ["Added", date(admin.createdAt)],
                ["Last active", lastActive(admin.lastActiveAt)],
                ...(admin.status === "INVITED" ? ([["Invitation", invitation(admin.invitationExpiresAt)]] as const) : []),
              ]}
            />
          </Panel>
          <Panel title="Security">
            <KeyValues
              pairs={[
                ["Sign-in code", <CodeBadge key="code" on={admin.codeSet} />],
                ["Sign-in", admin.locked ? "Locked after failed attempts" : "Not locked"],
              ]}
            />
          </Panel>
          <Panel title="Permissions" description={`${plural(admin.permissions.length, "permission")} from the role ${admin.role.name}`}>
            <div className="chips">
              {areas.map(({ area }) => (
                <span key={area} className="chip">
                  {area}
                </span>
              ))}
            </div>
          </Panel>
        </div>
      </div>
      {dialog}
    </>
  );
}

function invitation(expiresAt: string | null): string {
  if (!expiresAt) return "No open link";
  return new Date(expiresAt).getTime() > Date.now() ? `Open until ${dateTime(expiresAt)}` : `Ended ${dateTime(expiresAt)}`;
}

function OpenSessions({ admin }: { admin: Detail }) {
  const { can } = useSession();
  const [ending, setEnding] = useState<Schema["OperatorSessionEntry"]>();
  const query = useQuery({
    queryKey: ["table", "operator-sessions", admin.id],
    queryFn: ({ signal }) => api<Schema["OperatorSessionPageResponse"]>("GET", `operator-sessions?operatorId=${admin.id}&limit=100`, { signal }),
  });
  const sessions = query.data?.data;
  return (
    <Panel title="Active sessions" flush>
      {!sessions && query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !sessions ? (
        <div className="panel-body">
          <Loading>
            <Skeleton width="70%" />
            <Skeleton width="50%" />
          </Loading>
        </div>
      ) : sessions.length === 0 ? (
        <State icon={MonitorOff} title="Not signed in" />
      ) : (
        <ul className="list">
          {sessions.map((session) => (
            <li key={session.id}>
              <span className="grow">
                <span className="medium">{deviceName(session.device)}</span>
                <br />
                <span className="xsmall muted">
                  {session.ip ?? "Unknown address"} · {relative(session.lastSeenAt)}
                </span>
              </span>
              {session.current ? (
                <Badge tone="info">This session</Badge>
              ) : (
                can("admins.manage") && (
                  <Button small onClick={() => setEnding(session)} aria-label={`End session on ${deviceName(session.device)}`}>
                    End
                  </Button>
                )
              )}
            </li>
          ))}
        </ul>
      )}
      {ending && <EndSessionDialog session={ending} close={() => setEnding(undefined)} />}
    </Panel>
  );
}
