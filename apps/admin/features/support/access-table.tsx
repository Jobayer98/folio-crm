"use client";
import { accessHoursText } from "@folio/contracts/support";
import { ArrowRight, Building2, KeyRound } from "lucide-react";
import { AccessStateBadge, accessStates, scopeNames } from "../../components/access-status";
import type { MenuEntry } from "../../components/overlays";
import { type Column, DataTable, type Filter, type TableConfig, specOf } from "../../components/table/data-table";
import { Titled } from "../../components/ui";
import { dateTime, relative } from "../../lib/format";
import { useSession } from "../shell/public";
import type { AccessSummary } from "./access-data";

const number: Column<AccessSummary> = { key: "number", label: "Request", sort: "number", render: ({ number, createdAt }) => <Titled plain title={number} detail={`Asked ${relative(createdAt)}`} /> };
const business: Column<AccessSummary> = { key: "business", label: "Business", sort: "business", render: ({ business: { name } }) => <span className="wrap-anywhere">{name}</span> };
const rest: ReadonlyArray<Column<AccessSummary>> = [
  { key: "scopes", label: "What", render: ({ scopes, hours }) => <div className="cell-text">{scopeNames(scopes)}<span className="block xsmall muted">For {accessHoursText(hours)}</span></div> },
  { key: "state", label: "State", render: ({ state }) => <AccessStateBadge state={state} /> },
  { key: "requester", label: "Requested by", sort: "requester", render: ({ requestedBy }) => <span className="nowrap">{requestedBy}</span> },
  { key: "ends", label: "Ends", sort: "ends", render: ({ endsAt }) => <span className="nowrap">{dateTime(endsAt)}</span> },
];
const base = {
  path: "access-requests",
  defaultSort: "-number",
  defaultSize: 25 as const,
  rowKey: ({ id }: AccessSummary) => id,
  rowName: ({ number: name }: AccessSummary) => name,
  rowHref: ({ id }: AccessSummary) => `/support/access/${id}`,
};
const config: TableConfig<AccessSummary> = {
  ...base,
  label: "Access requests",
  search: "Search number, business or administrator",
  empty: { icon: KeyRound, title: "No access requests yet", text: "Ask for access from a ticket or from a business. An Owner of the business decides." },
  columns: [number, business, ...rest],
};
const spec = specOf(config, ["state"]);
const filters: readonly Filter[] = [{ name: "state", label: "State", options: Object.entries(accessStates).map(([value, { label }]) => ({ value, label })) }];

export function AccessTable() {
  const { can } = useSession();
  const rowActions = ({ id, business: { id: businessId } }: AccessSummary): MenuEntry[] => [
    { label: "Open request", icon: ArrowRight, href: `/support/access/${id}` },
    ...(can("businesses.view") ? [{ label: "View business", icon: Building2, href: `/businesses/${businessId}` }] : []),
  ];
  return <DataTable config={{ ...config, rowActions }} spec={spec} filters={filters} />;
}
