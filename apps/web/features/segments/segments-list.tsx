"use client";
import { segmentLimits } from "@folio/contracts/marketing";
import { ListFilter, Plus, TriangleAlert } from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { PageSkeleton } from "../../components/shared/page-skeleton";
import { ButtonSkeleton, TableSkeleton, TextSkeleton, type TableShape } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { describeFilter, useFields, type FieldDescriptor, type FilterGroup } from "../analytics/public";
import { useCompanyNames } from "../customers/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useMembership, useModule, useWorkspaceId } from "../tenancy/public";
import type { Segment } from "./api";
import { useMemberOptions, useSegmentCounts, useSegmentDelete, useSegments } from "./queries";
import { SegmentDialog } from "./segment-dialog";
import { companiesNamed, entitiesFor, people } from "./words";

const description = "Groups of contacts or leads that meet the same conditions. Who is in them is always up to date.";
const table: TableShape = {
  actions: true,
  columns: [{ label: "Segment", cell: "titleAndDetail" }, { label: "Of" }, { label: "Conditions" }, { label: "People now", cell: "amount" }],
};
const cell = "px-4 py-3 align-top max-md:p-0";

/** The route's placeholder: its real title, with the table still to come. */
export function SegmentsSkeleton() {
  return (
    <PageSkeleton>
      <PageHeader title="Segments" description={description} actions={<ButtonSkeleton primary className="w-36" />} />
      <TableSkeleton {...table} />
    </PageSkeleton>
  );
}

/** The workspace's segments: what each asks for and how many people meet it now, as far as the member can see. */
export function SegmentsList() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const permissions = membership.data?.permissions ?? [];
  const entities = entitiesFor(permissions);
  const allowed = permissions.includes("segments.read") && entities.length > 0;
  const manages = permissions.includes("segments.manage");
  const ready = useModule(workspaceId, "marketing") && allowed;
  const list = useSegments(workspaceId, ready);
  const counts = useSegmentCounts(workspaceId, ready && Boolean(list.data?.length));
  const contactFields = useFields(workspaceId, "contacts", ready && entities.includes("CONTACT"));
  const leadFields = useFields(workspaceId, "leads", ready && entities.includes("LEAD"));
  const fieldsOf = { CONTACT: contactFields, LEAD: leadFields };
  const { options: members } = useMemberOptions(workspaceId);
  const companyIds = useMemo(
    () => companiesNamed((list.data ?? []).filter((segment) => segment.entity === "CONTACT").map((segment) => segment.filter as FilterGroup), contactFields.data ?? []),
    [list.data, contactFields.data],
  );
  const companies = useCompanyNames(workspaceId, companyIds);
  const [editing, setEditing] = useState<Segment | "new" | null>(null);
  const [deleting, setDeleting] = useState<Segment | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const remove = useSegmentDelete(workspaceId);
  const newButton = useRef<HTMLButtonElement>(null);
  // Set once a segment is deleted: the button that opened the dialog went with its row.
  const after = useRef<HTMLElement | null>(null);
  /** The button that opened the form. */
  const opener = useRef<HTMLElement | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const full = (list.data?.length ?? 0) >= segmentLimits.segments;
  useLayoutEffect(() => {
    // The last place is taken, which disables the button; a browser takes the focus from it for good.
    if (full && document.activeElement === newButton.current) tableRef.current?.focus();
  }, [full]);

  if (membership.data && !allowed) {
    return (
      <div className="grid min-w-0 gap-6">
        <PageHeader title="Segments" description={description} />
        <p className="m-0 text-sm text-ink-muted">Your role in this workspace can't see segments. Ask an owner or admin if you need to.</p>
      </div>
    );
  }

  /** Back to the button that opened the form, or near it: meanwhile its row may have gone, or the last place been taken. */
  const focusAfterForm = (event: Event) => {
    event.preventDefault();
    for (const place of [opener.current, newButton.current, tableRef.current]) {
      place?.focus();
      if (place && document.activeElement === place) return;
    }
  };
  const openForm = (button: HTMLElement, what: Segment | "new") => {
    opener.current = button;
    setEditing(what);
  };
  const nameOf = (field: FieldDescriptor, value: string) => {
    if (field.type === "membership") return members.find((member) => member.value === value)?.label;
    return field.reference === "company" ? (companies.get(value) ?? "another company") : undefined;
  };
  const conditionsOf = (segment: Segment) => {
    const fields = fieldsOf[segment.entity];
    if (fields.data) return describeFilter(segment.filter as FilterGroup, fields.data, nameOf);
    return fields.isError ? "The conditions could not be read. Open the segment to try again." : null;
  };
  const sizeOf = (segment: Segment) => {
    if (segment.problem) return <span className="text-ink-muted">None</span>;
    const count = counts.data?.get(segment.id);
    if (count !== undefined) return count === null ? <span className="text-ink-muted">None</span> : count.toLocaleString("en-US");
    if (counts.isError && !counts.isFetching) return <span className="text-ink-muted">Not counted</span>;
    return <TextSkeleton className="ml-auto w-10 max-md:ml-0" />;
  };
  const segments = list.data ?? [];
  const blocking = [membership, list].find((query) => failureScope(query) === "load");
  const countScope = failureScope(counts);
  const deleteFailure = remove.error && {
    message: remove.error instanceof ApiFailure && remove.error.code === "VERSION_CONFLICT" ? "Someone else changed this segment. Close this window and look at it again before you delete it." : failureMessage(remove.error),
    requestId: failureReference(remove.error),
  };

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Segments"
        description={description}
        actions={
          ready && manages && (
            <Button ref={newButton} variant="primary" aria-haspopup="dialog" disabled={!list.data || full} onClick={(event) => openForm(event.currentTarget, "new")}>
              <Plus aria-hidden="true" />
              New segment
            </Button>
          )
        }
      />
      {failureScope(list) === "refresh" && <RefreshFailure requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />}
      {countScope === "refresh" && failureScope(list) !== "refresh" && <RefreshFailure requestId={failureReference(counts.error)} onRetry={() => void counts.refetch()} />}
      {countScope === "load" && (
        <ErrorState tone="warning" message="The people in your segments could not be counted." requestId={failureReference(counts.error)} onRetry={() => void counts.refetch()} />
      )}
      {blocking ? (
        <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
      ) : !list.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading segments" />
          <TableSkeleton {...table} actions={manages} />
        </div>
      ) : segments.length === 0 ? (
        <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-12 text-center">
          <ListFilter className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold text-ink">No segments yet</h2>
          <p className="m-0 max-w-md text-sm text-ink-muted">For example, every contact with a certain tag, or the leads that came from your website.</p>
        </div>
      ) : (
        <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
          <table ref={tableRef} tabIndex={-1} aria-label="Segments" className="w-full outline-none border-collapse text-left text-sm max-md:block">
            <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
              <tr>
                {table.columns.map((column) => (
                  <th key={column.label} scope="col" className={`px-4 py-2.5 font-medium whitespace-nowrap ${column.cell === "amount" ? "text-right" : ""}`}>
                    {column.label}
                  </th>
                ))}
                {manages && (
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="max-md:block">
              {segments.map((segment) => (
                <tr key={segment.id} className="border-t border-border-subtle max-md:grid max-md:gap-1.5 max-md:px-4 max-md:py-3 max-md:first:border-t-0">
                  <td className={`${cell} md:min-w-56`}>
                    <span className="grid min-w-0 gap-0.5">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-ink [overflow-wrap:anywhere]">
                        {segment.name}
                        {segment.problem && <Badge tone="warning">Needs attention</Badge>}
                      </span>
                      <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">Made by {segment.createdBy.name}</span>
                    </span>
                  </td>
                  <td className={cell}>{people[segment.entity].label}</td>
                  <td className={`${cell} min-w-0 text-ink-muted [overflow-wrap:anywhere]`}>
                    {segment.problem ? (
                      <span className="flex items-start gap-1.5 text-ink">
                        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                        <span>Holds nobody, because something its conditions use is gone.{manages ? " Edit it to choose new ones." : ""}</span>
                      </span>
                    ) : (
                      (conditionsOf(segment) ?? <TextSkeleton className="w-48" />)
                    )}
                  </td>
                  <td className={`${cell} text-right tabular-nums max-md:flex max-md:items-center max-md:gap-1.5 max-md:text-left`}>
                    <span className="text-ink-muted md:hidden">People now:</span>
                    {sizeOf(segment)}
                  </td>
                  {manages && (
                    <td className="px-2 py-1.5 align-top whitespace-nowrap max-md:p-0">
                      <span className="flex items-center gap-0.5 max-md:-ml-3 md:justify-end">
                        <Button size="sm" variant="ghost" className="max-md:h-10" aria-haspopup="dialog" aria-label={`Edit ${segment.name}`} onClick={(event) => openForm(event.currentTarget, segment)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-danger max-md:h-10"
                          aria-haspopup="dialog"
                          aria-label={`Delete ${segment.name}`}
                          onClick={() => {
                            remove.reset();
                            after.current = null;
                            setDeleting(segment);
                          }}
                        >
                          Delete
                        </Button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="m-0 border-t border-border-subtle px-4 py-2.5 text-meta text-ink-muted">
            {segments.length} of {segmentLimits.segments} segments.{full && manages ? " Delete one you no longer need to add another." : ` People are counted from the ${entities.map((entity) => people[entity].many).join(" and ")} you can see.`}
          </p>
        </div>
      )}

      {editing && (
        <SegmentDialog
          workspaceId={workspaceId}
          segment={editing === "new" ? null : editing}
          entities={entities}
          onClose={() => setEditing(null)}
          onCloseAutoFocus={focusAfterForm}
          onDone={(saved) => {
            setEditing(null);
            setToast(`“${saved.name}” saved`);
          }}
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(next) => {
          if (next) return;
          setDeleting(null);
          remove.reset();
        }}
        title="Delete this segment?"
        description={`“${deleting?.name ?? ""}” goes away for everyone in the workspace. The ${deleting ? people[deleting.entity].many : "people"} in it stay as they are.`}
        confirmLabel="Delete segment"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        returnFocusTo={after}
        error={deleting ? deleteFailure : null}
        onConfirm={() => {
          if (!deleting) return;
          remove.mutate(deleting, {
            onSuccess: () => {
              setToast(`“${deleting.name}” deleted`);
              after.current = newButton.current;
              setDeleting(null);
            },
            onError: (error) => {
              // Someone else deleted it, so its row goes here too.
              if (error instanceof ApiFailure && error.code === "NOT_FOUND") after.current = newButton.current;
            },
          });
        }}
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}
