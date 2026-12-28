"use client";
import { useQuery } from "@tanstack/react-query";
import { Ban, Building2, CirclePlay, Info, Lock, LockOpen, Mail, MonitorOff, MonitorX, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { BusinessStatusBadge } from "../../components/business-status";
import { DataTable, type TableConfig, specOf } from "../../components/table/data-table";
import { Avatar, Badge, Button, Callout, ErrorState, Icon, KeyValues, LinkTabs, NotFoundState, PageHeader, Panel, RefreshFailure } from "../../components/ui";
import { UserStatusBadge } from "../../components/user-status";
import { type Schema, api, isMissing } from "../../lib/api";
import { date, dateTime, deviceName, plural, relative } from "../../lib/format";
import { entrySpec, entryTable } from "../audit/public";
import { roles } from "../businesses/public";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { EndSessionDialog, useUserActions } from "./actions";
import { type SecurityEvent, type UserDetail, VerifiedBadge, eventLabels } from "./data";
import { type UserTab, userTabs } from "./tabs";

type Membership = Schema["OperatorUserMembership"];
type Session = Schema["OperatorUserSession"];

const hrefOf = (id: string, tab: UserTab) => `/users/${id}${tab === "profile" ? "" : `/${tab}`}`;
const none = <span className="muted">—</span>;

/** One user: their account, where they belong and are signed in, and what happened to their sign-in. Never a password. */
export function UserPage({ tab }: { tab: UserTab }) {
  const { userId } = useParams<{ userId: string }>();
  const { can } = useSession();
  const query = useQuery({
    queryKey: ["user", userId],
    queryFn: ({ signal }) => api<Schema["OperatorUserResponse"]>("GET", `users/${encodeURIComponent(userId)}`, { signal }),
    enabled: can("users.view"),
  });
  const user = query.data?.data;
  const title = user ? (tab === "profile" ? user.name : `${userTabs[tab]} · ${user.name}`) : "User";
  return (
    <Page title={title} permission="users.view" parent={{ label: "Users", href: "/users" }}>
      {user ? (
        <>
          {query.isError && <RefreshFailure what="This user" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Frame user={user} tab={tab} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="User" back="/users" backLabel="Back to users" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

function Frame({ user, tab }: { user: UserDetail; tab: UserTab }) {
  const { entries, dialog } = useUserActions();
  const { id, name, status, disabled, lockedAt } = user;
  const possible = entries(user);
  // What opens the account again stands in the notice that says why it is closed.
  const opens = (icon: typeof CirclePlay) => possible.find((entry) => entry.icon === icon);
  const enable = opens(CirclePlay);
  const unlock = opens(LockOpen);
  const content: Record<UserTab, ReactNode> = {
    profile: <Profile user={user} />,
    memberships: <Memberships id={id} name={name} />,
    sessions: <Sessions user={user} />,
    security: <SecurityEvents id={id} name={name} />,
    audit: <Audit id={id} name={name} />,
  };
  const act = (entry: (typeof possible)[number] | undefined, label: string) =>
    entry && (
      <Button small {...(entry.icon && { icon: entry.icon })} onClick={entry.onSelect}>
        {label}
      </Button>
    );
  return (
    <>
      <PageHeader
        title={name}
        leading={<Avatar size="lg" name={name} />}
        badges={<UserStatusBadge status={status} />}
        meta={
          <>
            <span>
              <Icon of={Mail} />
              {user.email}
            </span>
            <span>
              <Icon of={Building2} />
              {plural(user.businesses, "business", "businesses")}
            </span>
          </>
        }
        actions={possible
          .filter((entry) => entry !== enable && entry !== unlock)
          .map(({ label, icon, danger, onSelect }) => (
            <Button key={label} {...(icon && { icon })} {...(danger && { variant: "danger-soft" as const })} onClick={onSelect}>
              {label}
            </Button>
          ))}
      />
      {disabled && (
        <Callout tone="danger" icon={Ban} action={act(enable, "Enable")}>
          <strong>Disabled {dateTime(disabled.at)}.</strong> {disabled.reason}
        </Callout>
      )}
      {lockedAt && !disabled && (
        <Callout tone="warning" icon={Lock} action={act(unlock, "Unlock")}>
          <strong>Locked {dateTime(lockedAt)} after too many failed sign-ins.</strong> The right password is refused too. A password reset by email also unlocks.
        </Callout>
      )}
      <LinkTabs
        label="User sections"
        current={hrefOf(id, tab)}
        tabs={(Object.keys(userTabs) as UserTab[]).map((key) => ({ href: hrefOf(id, key), label: userTabs[key], ...(key === "memberships" && { count: user.memberships }), ...(key === "sessions" && { count: user.sessions }) }))}
      />
      {content[tab]}
      {dialog}
    </>
  );
}

function Profile({ user }: { user: UserDetail }) {
  return (
    <Panel title="Profile" description="Their name, email and password are theirs to change.">
      <KeyValues
        pairs={[
          ["Name", user.name],
          ["Email", user.email],
          ["Email verification", <VerifiedBadge key="verified" verified={user.verified} />],
          ["Status", <UserStatusBadge key="status" status={user.status} />],
          ["Registered", dateTime(user.registeredAt)],
          ["Last active", user.lastActiveAt ? relative(user.lastActiveAt) : "Never"],
          ["User ID", <span key="id" className="mono">{user.id}</span>],
        ]}
      />
    </Panel>
  );
}

const membershipColumns: TableConfig<Membership>["columns"] = [
  { key: "business", label: "Business", render: ({ business }) => <span className="medium">{business.name}</span> },
  { key: "role", label: "CRM role", render: ({ role }) => <Badge tone="plain">{roles[role]}</Badge> },
  { key: "status", label: "Membership", render: ({ status }) => (status === "ACTIVE" ? <Badge tone="success">Active</Badge> : <Badge>Deactivated</Badge>) },
  { key: "business-status", label: "Business status", render: ({ business }) => <BusinessStatusBadge status={business.status} /> },
  { key: "since", label: "Since", render: ({ joinedAt }) => <span className="nowrap">{date(joinedAt)}</span> },
];
const membershipBase = {
  label: "", path: "", defaultSort: "", defaultSize: 25, columns: membershipColumns, rowKey: ({ id }: Membership) => id, rowName: ({ business }: Membership) => business.name,
  empty: { icon: Building2, title: "No memberships", text: "This user belongs to no business." },
} satisfies TableConfig<Membership>;
const membershipSpec = specOf<Membership>(membershipBase, []);
function Memberships({ id, name }: { id: string; name: string }) {
  const { can } = useSession();
  const linked = can("businesses.view");
  const config = useMemo<TableConfig<Membership>>(
    () => ({ ...membershipBase, label: `Memberships of ${name}`, path: `users/${id}/memberships`, ...(linked && { rowHref: ({ business }: Membership) => `/businesses/${business.id}` }) }),
    [id, name, linked],
  );
  return (
    <>
      <Callout tone="neutral" icon={Info}>
        Each business gives its own roles and changes them in its own settings.
      </Callout>
      <DataTable config={config} spec={membershipSpec} filters={[]} />
    </>
  );
}

const sessionColumns: TableConfig<Session>["columns"] = [
  { key: "device", label: "Device", render: ({ device }) => <span className="medium">{deviceName(device)}</span> },
  { key: "ip", label: "IP address", render: ({ ip }) => (ip ? <span className="mono">{ip}</span> : none) },
  { key: "started", label: "Started", render: ({ startedAt }) => <span className="nowrap">{dateTime(startedAt)}</span> },
  { key: "seen", label: "Last seen", render: ({ lastSeenAt }) => <span className="nowrap">{relative(lastSeenAt)}</span> },
];
const sessionBase = {
  label: "", path: "", defaultSort: "", defaultSize: 25, columns: sessionColumns, rowKey: ({ id }: Session) => id, rowName: ({ device }: Session) => deviceName(device),
  empty: { icon: MonitorOff, title: "No active sessions", text: "This user is signed out everywhere." },
} satisfies TableConfig<Session>;
const sessionSpec = specOf<Session>(sessionBase, []);
function Sessions({ user }: { user: UserDetail }) {
  const { can } = useSession();
  const [ending, setEnding] = useState<Session>();
  const manage = can("users.manage");
  const { id, name } = user;
  const config = useMemo<TableConfig<Session>>(
    () => ({ ...sessionBase, label: `Sessions of ${name}`, path: `users/${id}/sessions`, ...(manage && { rowActions: (session: Session) => [{ label: "End session", icon: MonitorX, danger: true, onSelect: () => setEnding(session) }] }) }),
    [id, name, manage],
  );
  return (
    <>
      <DataTable config={config} spec={sessionSpec} filters={[]} />
      {ending && <EndSessionDialog user={user} session={ending} close={() => setEnding(undefined)} />}
    </>
  );
}

const eventColumns: TableConfig<SecurityEvent>["columns"] = [
  { key: "event", label: "Event", render: ({ kind }) => <Badge tone={eventLabels[kind].tone}>{eventLabels[kind].label}</Badge> },
  { key: "time", label: "Time", render: ({ occurredAt }) => <span className="nowrap">{dateTime(occurredAt)}</span> },
  { key: "ip", label: "IP address", render: ({ ip }) => (ip ? <span className="mono">{ip}</span> : none) },
  { key: "device", label: "Device", render: ({ device }) => (device ? deviceName(device) : none) },
];
const eventBase = {
  label: "", path: "", defaultSort: "", defaultSize: 25, columns: eventColumns, rowKey: ({ id }: SecurityEvent) => id, rowName: ({ kind }: SecurityEvent) => eventLabels[kind].label,
  empty: { icon: ShieldCheck, title: "No security events", text: "Sign-ins, failures, locks and password resets appear here." },
} satisfies TableConfig<SecurityEvent>;
const eventSpec = specOf<SecurityEvent>(eventBase, []);
function SecurityEvents({ id, name }: { id: string; name: string }) {
  const config = useMemo<TableConfig<SecurityEvent>>(() => ({ ...eventBase, label: `Security events of ${name}`, path: `users/${id}/security-events` }), [id, name]);
  return <DataTable config={config} spec={eventSpec} filters={[]} />;
}

function Audit({ id, name }: { id: string; name: string }) {
  const { can } = useSession();
  const config = useMemo(() => entryTable(`What administrators did to ${name}`, `users/${id}/audit`, "What administrators do to this user appears here."), [id, name]);
  return (
    <>
      <Callout tone="neutral" icon={Lock} action={can("audit.view") && <Link className="small" href={`/audit?search=${id}`}>Open in audit log</Link>}>
        What administrators did to this user. What they do in a business stays in its own audit log.
      </Callout>
      <DataTable config={config} spec={entrySpec} filters={[]} />
    </>
  );
}
