"use client";
import { MonitorOff, Plus, UserPlus, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Badge, Button, Callout, LinkButton, LinkTabs, Metrics, PageHeader, Person } from "../../components/ui";
import type { Schema } from "../../lib/api";
import { failureText } from "../../lib/api";
import { dateTime, deviceName, relative } from "../../lib/format";
import { Page, useSession } from "../shell/public";
import { EndSessionDialog, InviteDialog, useAdminActions } from "./actions";
import { type Admin, CodeBadge, StatusBadges, lastActive, statuses, useRoles, useSummary } from "./data";
import { RolesTab } from "./roles-tab";

type SessionEntry = Schema["OperatorSessionEntry"];
type Tab = "admins" | "roles" | "sessions";
const paths: Record<Tab, string> = { admins: "/admins", roles: "/admins/roles", sessions: "/admins/sessions" };
const TITLE = "Administrators & Roles";

/** Who can run the platform and what each of them may do, in three tabs with an address each. */
export function AdminsPage({ tab }: { tab: Tab }) {
  const names = { admins: TITLE, roles: "Roles", sessions: "Active sessions" };
  return (
    <Page title={names[tab]} permission="admins.view" {...(tab !== "admins" && { parent: { label: TITLE, href: "/admins" } })}>
      <Frame tab={tab}>{tab === "admins" ? <AdminsTab /> : tab === "roles" ? <RolesTab /> : <SessionsTab />}</Frame>
    </Page>
  );
}

function Frame({ tab, children }: { tab: Tab; children: ReactNode }) {
  const { can } = useSession();
  const [inviting, setInviting] = useState(false);
  const summary = useSummary();
  const counts = summary.data?.data;
  return (
    <>
      <PageHeader
        title={TITLE}
        description="Who can run the platform, and what each of them may do."
        {...(can("admins.manage") && {
          actions: (
            <>
              {tab === "roles" && (
                <LinkButton icon={Plus} href="/admins/roles/new">
                  Create role
                </LinkButton>
              )}
              <Button icon={UserPlus} variant="primary" onClick={() => setInviting(true)}>
                Invite administrator
              </Button>
            </>
          ),
        })}
      />
      {summary.isError && !counts ? (
        <Callout tone="danger" action={<Button small onClick={() => summary.refetch()} pending={summary.isFetching}>Try again</Button>}>
          The figures did not load. {failureText(summary.error)}
        </Callout>
      ) : (
        <Metrics
          label="Security status"
          items={[
            { label: "Active", value: counts?.active, href: "/admins?status=ACTIVE" },
            { label: "Super Admins", value: counts?.activeSuperAdmins, hint: counts && counts.activeSuperAdmins < 2 ? "Add a second one" : undefined },
            { label: "Without a code", value: counts?.activeWithoutCode, hint: counts?.activeWithoutCode === 0 ? "All set up" : undefined },
            { label: "Invited", value: counts?.invited, href: "/admins?status=INVITED" },
            { label: "Suspended", value: counts?.suspended, href: "/admins?status=SUSPENDED" },
          ]}
        />
      )}
      <LinkTabs
        label="Administration sections"
        current={paths[tab]}
        tabs={[
          { href: paths.admins, label: "Administrators", count: counts && counts.active + counts.invited + counts.suspended },
          { href: paths.roles, label: "Roles", count: counts?.roles },
          { href: paths.sessions, label: "Active sessions", count: counts?.sessions },
        ]}
      />
      {children}
      {inviting && <InviteDialog close={() => setInviting(false)} />}
    </>
  );
}

const admins: TableConfig<Admin> = {
  label: "Administrators",
  path: "operators",
  exportName: "administrators",
  defaultSort: "-active",
  defaultSize: 25,
  search: "Search name or email",
  rowKey: ({ id }) => id,
  rowName: ({ name }) => name,
  rowHref: ({ id }) => `/admins/${id}`,
  empty: { icon: Users, title: "No administrators", text: "Invite the first one." },
  columns: [
    { key: "name", label: "Administrator", sort: "name", render: ({ name, email }) => <Person name={name} detail={email} /> },
    { key: "role", label: "Role", sort: "role", render: ({ role }) => role.name },
    { key: "status", label: "Status", sort: "status", render: (admin) => <StatusBadges admin={admin} /> },
    { key: "code", label: "Sign-in code", render: ({ codeSet }) => <CodeBadge on={codeSet} /> },
    { key: "sessions", label: "Sessions", numeric: true, render: ({ sessions }) => sessions },
    { key: "active", label: "Last active", sort: "active", render: ({ lastActiveAt }) => lastActive(lastActiveAt) },
    { key: "added", label: "Added", hidden: true, render: ({ createdAt }) => <span className="nowrap">{dateTime(createdAt)}</span> },
  ],
};
const adminsSpec = specOf(admins, ["roleId", "status"]);

function AdminsTab() {
  const { menu, dialog } = useAdminActions();
  const roles = useRoles();
  const filters: Filter[] = [
    { name: "roleId", label: "Role", options: (roles.data?.data ?? []).map(({ id, name }) => ({ value: id, label: name })) },
    { name: "status", label: "Status", options: Object.entries(statuses).map(([value, { label }]) => ({ value, label })) },
  ];
  return (
    <>
      <DataTable config={{ ...admins, rowActions: menu }} spec={adminsSpec} filters={filters} />
      {dialog}
    </>
  );
}

const sessionSpecBase: Omit<TableConfig<SessionEntry>, "columns"> = {
  label: "Active sessions",
  path: "operator-sessions",
  defaultSort: "-seen",
  defaultSize: 25,
  search: "Search name or email",
  rowKey: ({ id }) => id,
  rowName: ({ operator, device }) => `${operator.name}, ${deviceName(device)}`,
  rowHref: ({ operator }) => `/admins/${operator.id}`,
  empty: { icon: MonitorOff, title: "No active sessions", text: "Nobody is signed in." },
};
const sessionColumns = (end: ((session: SessionEntry) => void) | undefined): TableConfig<SessionEntry>["columns"] => [
  { key: "operator", label: "Administrator", render: ({ operator }) => <Person small name={operator.name} detail={operator.role} /> },
  { key: "device", label: "Device", render: ({ device }) => deviceName(device) },
  { key: "ip", label: "IP address", render: ({ ip }) => (ip ? <span className="mono">{ip}</span> : "—") },
  { key: "started", label: "Started", render: ({ createdAt }) => <span className="nowrap">{dateTime(createdAt)}</span> },
  { key: "seen", label: "Last seen", sort: "seen", render: ({ lastSeenAt }) => <span className="nowrap">{relative(lastSeenAt)}</span> },
  {
    key: "end",
    label: "Session",
    render: (session) =>
      session.current ? (
        <Badge tone="info">Yours</Badge>
      ) : end ? (
        <Button small onClick={() => end(session)} aria-label={`End the session of ${session.operator.name} on ${deviceName(session.device)}`}>
          End
        </Button>
      ) : (
        <Badge>Open</Badge>
      ),
  },
];
const sessionsSpec = specOf({ ...sessionSpecBase, columns: sessionColumns(undefined) }, []);

function SessionsTab() {
  const { can } = useSession();
  const [ending, setEnding] = useState<SessionEntry>();
  return (
    <>
      <DataTable config={{ ...sessionSpecBase, columns: sessionColumns(can("admins.manage") ? setEnding : undefined) }} spec={sessionsSpec} filters={[]} />
      {ending && <EndSessionDialog session={ending} close={() => setEnding(undefined)} />}
    </>
  );
}
