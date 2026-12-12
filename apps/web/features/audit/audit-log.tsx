"use client";
import { isCalendarDay } from "@folio/contracts/analytics";
import { ScrollText } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { DateField } from "../../components/shared/date-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { isRecordId } from "../../lib/record-id";
import { setUrl } from "../../lib/url";
import { usePipelines } from "../sales/public";
import { failureMessage, failureReference, failureScope, useMembers, useMembership, useTeams, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { AuditFilter } from "./api";
import { AuditSkeleton, EntriesSkeleton } from "./audit-skeleton";
import type { Names } from "./change-list";
import { EntryTable } from "./entry-table";
import { entityLabel, entityName } from "./labels";
import { useAuditEntries } from "./queries";

/** Who changed what in the workspace, for Owners and Admins. The filters are kept in the address. */
export function AuditLog() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const failed = [membership, settings].find((query) => query.isError && query.data === undefined);
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader level={2} title="Audit log" description="Every change to records, members and settings, newest first. Only owners and admins see it." />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !membership.data || !settings.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading the audit log" />
          <AuditSkeleton />
        </div>
      ) : !membership.data.permissions.includes("audit.read") ? (
        <p className="m-0 text-sm text-ink-muted">Only owners and admins of this workspace can see the audit log.</p>
      ) : (
        <Entries workspaceId={workspaceId} zone={settings.data.timezone} currency={settings.data.currency} />
      )}
    </div>
  );
}

/** The filters in an address. Anything unusable is left out, and so is an end before its start. */
function readFilter(params: { get: (name: string) => string | null }): AuditFilter {
  const type = params.get("type") ?? "";
  const entityType = Object.hasOwn(entityLabel, type) ? type : "";
  const id = (name: string) => {
    const value = params.get(name) ?? "";
    return isRecordId(value) ? value.toLowerCase() : "";
  };
  const day = (name: string) => {
    const value = params.get(name) ?? "";
    return isCalendarDay(value) ? value : "";
  };
  const from = day("from");
  const to = day("to");
  return { entityType, entityId: entityType && id("record"), actorMembershipId: id("member"), from, to: from && to < from ? "" : to };
}

/** Names for the IDs in the entries, as they are now. */
function useNames(workspaceId: string, zone: string, currency: string) {
  const members = useMembers(workspaceId);
  const pipelines = usePipelines(workspaceId, true);
  const teams = useTeams(workspaceId);
  // Members beyond the first page are needed too: for the filter, and for the owners named inside entries.
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = members;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const people = useMemo(() => (members.data?.pages ?? []).flatMap((page) => page.data), [members.data]);
  const names = useMemo(
    (): Names => ({
      workspaceId,
      zone,
      currency,
      members: new Map(people.map((member) => [member.membershipId, member.name])),
      others: new Map([
        ...(pipelines.data ?? []).flatMap((one) => [[one.id, one.name] as const, ...one.stages.map((stage) => [stage.id, stage.name] as const)]),
        ...(teams.data ?? []).map((team) => [team.teamId, team.name] as const),
      ]),
    }),
    [workspaceId, zone, currency, people, pipelines.data, teams.data],
  );
  return { people, names };
}

function Entries({ workspaceId, zone, currency }: { workspaceId: string; zone: string; currency: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const filter = readFilter(params);
  const entries = useAuditEntries(workspaceId, filter);
  const { people, names } = useNames(workspaceId, zone, currency);
  const set = (change: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [name, value] of Object.entries(change)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    const text = next.toString();
    if (text !== params.toString()) setUrl(text ? `${pathname}?${text}` : pathname);
  };
  const scope = failureScope(entries);
  const rows = entries.data?.pages.flatMap((page) => page.data) ?? [];
  const filtered = Object.values(filter).some(Boolean);
  return (
    <div className="grid min-w-0 gap-4">
      <search aria-label="Filter the audit log" className="flex flex-wrap items-start gap-3">
        <div className="w-full md:w-44">
          <SelectField
            id="audit-type"
            label="Kind of record"
            emptyLabel="Any record"
            value={filter.entityType}
            options={Object.entries(entityLabel).map(([value, label]) => ({ value, label }))}
            onValueChange={(type) => set({ type, record: "" })}
          />
        </div>
        <ComboboxField
          id="audit-member"
          label="Member"
          className="w-full md:w-60"
          value={filter.actorMembershipId}
          selectedLabel={filter.actorMembershipId ? "Another member" : undefined}
          onChange={(member) => set({ member })}
          options={[
            { value: "", label: "Anyone" },
            ...people.map((member) => ({ value: member.membershipId, label: member.status === "ACTIVE" ? member.name : `${member.name} (deactivated)` })),
          ]}
          searchPlaceholder="Search members"
          emptyText="No member matches."
        />
        <Days from={filter.from} to={filter.to} onChange={set} />
        {filtered && (
          <Button variant="ghost" className="md:mt-6.5" onClick={() => setUrl(pathname)}>
            Clear filters
          </Button>
        )}
      </search>
      {filter.entityId && (
        <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-muted">
          Showing one {entityName(filter.entityType).toLowerCase()} only.
          <Button size="sm" onClick={() => set({ record: "" })}>
            Show all
          </Button>
        </p>
      )}
      {scope === "load" ? (
        <ErrorState message={failureMessage(entries.error)} requestId={failureReference(entries.error)} onRetry={() => void entries.refetch()} />
      ) : !entries.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading the audit log" />
          <EntriesSkeleton />
        </div>
      ) : (
        <>
          {scope === "refresh" && <RefreshFailure requestId={failureReference(entries.error)} onRetry={() => void entries.refetch()} />}
          {rows.length === 0 ? (
            <Nothing filtered={filtered} />
          ) : (
            <EntryTable
              rows={rows}
              names={names}
              busy={entries.isPlaceholderData}
              onOnly={filter.entityId ? undefined : (entry) => set({ type: entry.entity.type, record: entry.entity.id })}
            />
          )}
          {entries.hasNextPage && (
            <div>
              <Button pending={entries.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void entries.fetchNextPage()}>
                Load older entries
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function Nothing({ filtered }: { filtered: boolean }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <ScrollText className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h3 className="m-0 text-base font-semibold text-ink">{filtered ? "Nothing matches these filters" : "No activity recorded yet."}</h3>
      <p className="m-0 max-w-md text-sm text-ink-muted">
        {filtered ? "Try other dates, another member or any kind of record." : "Changes to records, members and settings appear here."}
      </p>
    </div>
  );
}

/** From and to, each optional. A date counts once it is whole and in order, so typing one never empties the list. */
function Days({ from, to, onChange }: { from: string; to: string; onChange: (change: Record<string, string>) => void }) {
  const [typed, setTyped] = useState({ from, to });
  const [left, setLeft] = useState({ from: false, to: false });
  useEffect(() => setTyped({ from, to }), [from, to]);
  const whole = (value: string) => value === "" || isCalendarDay(value);
  const reversed = (days: typeof typed) => days.from !== "" && days.to !== "" && whole(days.from) && whole(days.to) && days.to < days.from;
  const change = (next: typeof typed) => {
    setTyped(next);
    if (whole(next.from) && whole(next.to) && !reversed(next)) onChange(next);
  };
  const common = { min: "2000-01-01", maxLength: 10, className: "w-full md:w-40" } as const;
  return (
    <>
      <DateField
        {...common}
        id="audit-from"
        label="From"
        value={typed.from}
        onValueChange={(value) => change({ ...typed, from: value })}
        onBlur={() => setLeft({ ...left, from: true })}
        error={left.from && !whole(typed.from) ? "Enter a date." : undefined}
      />
      <DateField
        {...common}
        id="audit-to"
        label="To"
        value={typed.to}
        onValueChange={(value) => change({ ...typed, to: value })}
        onBlur={() => setLeft({ ...left, to: true })}
        error={reversed(typed) ? "Choose an end date on or after the start date." : left.to && !whole(typed.to) ? "Enter a date." : undefined}
      />
    </>
  );
}
