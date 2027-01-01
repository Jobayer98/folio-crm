"use client";
import { Users } from "lucide-react";
import { DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Button, Callout, Metrics, PageHeader, Person } from "../../components/ui";
import { UserStatusBadge, userStatuses } from "../../components/user-status";
import { failureText } from "../../lib/api";
import { date, number, relative } from "../../lib/format";
import { Page } from "../shell/public";
import { useUserActions } from "./actions";
import { type User, VerifiedBadge, useSummary } from "./data";

const config: TableConfig<User> = {
  label: "Users",
  path: "users",
  exportName: "users",
  defaultSort: "-active",
  defaultSize: 25,
  search: "Search name, email or ID",
  dateLabel: "Registered",
  rowKey: ({ id }) => id,
  rowName: ({ name }) => name,
  rowHref: ({ id }) => `/users/${id}`,
  empty: { icon: Users, title: "No users yet", text: "A user appears here when someone registers or accepts an invitation." },
  columns: [
    { key: "name", label: "User", sort: "name", render: ({ name, email }) => <Person name={name} detail={email} /> },
    { key: "status", label: "Status", sort: "status", render: ({ status }) => <UserStatusBadge status={status} /> },
    { key: "verified", label: "Email verified", sort: "verified", render: ({ verified }) => <VerifiedBadge verified={verified} /> },
    { key: "businesses", label: "Businesses", sort: "businesses", numeric: true, render: ({ businesses }) => number(businesses) },
    { key: "active", label: "Last active", sort: "active", render: ({ lastActiveAt }) => <span className="nowrap">{lastActiveAt ? relative(lastActiveAt) : "Never"}</span> },
    { key: "registered", label: "Registered", sort: "registered", render: ({ registeredAt }) => <span className="nowrap">{date(registeredAt)}</span> },
  ],
};
const spec = specOf(config, ["status", "verified", "businesses"]);
const filters: Filter[] = [
  { name: "status", label: "Status", options: Object.entries(userStatuses).map(([value, { label }]) => ({ value, label })) },
  { name: "verified", label: "Email", options: [{ value: "yes", label: "Verified" }, { value: "no", label: "Not verified" }] },
  { name: "businesses", label: "Businesses", options: [{ value: "none", label: "None" }, { value: "one", label: "One" }, { value: "several", label: "Several" }] },
];

/** Everyone who can sign in to the CRM. */
export function UsersPage() {
  return (
    <Page title="Users" permission="users.view">
      <Directory />
    </Page>
  );
}

function Directory() {
  const { menu, dialog } = useUserActions();
  const summary = useSummary();
  const counts = summary.data?.data;
  return (
    <>
      <PageHeader title="Users" description="Everyone who can sign in. One person is one user, however many businesses they work in." />
      {summary.isError && !counts ? (
        <Callout
          tone="danger"
          action={
            <Button small onClick={() => summary.refetch()} pending={summary.isFetching}>
              Try again
            </Button>
          }
        >
          The figures did not load. {failureText(summary.error)}
        </Callout>
      ) : (
        <Metrics
          label="Users in numbers"
          items={[
            { label: "All users", value: counts?.all, href: "/users" },
            { label: "Active in 30 days", value: counts?.activeRecently, hint: "Signed in or still working" },
            { label: "Locked", value: counts?.locked, hint: "After too many failed sign-ins", href: "/users?status=LOCKED" },
            { label: "Disabled", value: counts?.disabled, hint: "By an administrator", href: "/users?status=DISABLED" },
            { label: "Not verified", value: counts?.unverified, hint: "Email not confirmed", href: "/users?verified=no" },
          ]}
        />
      )}
      <DataTable config={{ ...config, rowActions: menu }} spec={spec} filters={filters} />
      {dialog}
    </>
  );
}
