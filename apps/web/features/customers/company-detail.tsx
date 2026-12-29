"use client";
import { ArchivedCustomFieldFacts, CustomFieldFacts, TagFacts, usePickList } from "../customization/public";
import { formatPhone } from "@folio/contracts/customers";
import { Archive, ChevronLeft, Ellipsis } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Toast } from "../../components/shared/toast";
import { Fact, RecordColumns } from "../../components/shared/record-layout";
import { RecordTabs, RecordTabsSkeleton } from "../../components/shared/record-tabs";
import { Person } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { isRecordId } from "../../lib/record-id";
import { useRecordTitle } from "../../lib/title";
import { setUrl } from "../../lib/url";
import { ApiFailure, ShareDialog, failureReference, failureScope, failureMessage, useMembership, useWorkspaceId } from "../tenancy/public";
import { ActivityCardSkeleton, ActivityTimeline, TasksPanel, TasksPanelSkeleton, useTimeline } from "../engagement/public";
import type { Company } from "./api";
import { CompanyActionDialogs, companyActions, type CompanyAction } from "./company-actions";
import { CompanyContacts, ContactRowsSkeleton } from "./company-contacts";
import { useCompany, useCompanyContacts } from "./queries";
import { MergeBanner, MergeDialog, MergedFromNotice, useMergedRedirect } from "./merge-dialog";
import { ButtonSkeleton, FactsSkeleton, RecordHeaderSkeleton } from "../../components/shared/skeletons";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Company detail. Values render as text and long values wrap. The Contacts section lists only the contacts the viewer
 * can see.
 */
export function CompanyDetail({ emails, files }: { emails?: ReactNode; files?: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const { companyId } = useParams<{ companyId: string }>();
  const company = useCompany(workspaceId, companyId);
  // Requested with the record, not after it, so the page fills in one step. Their sections show the results.
  useCompanyContacts(workspaceId, companyId);
  useTimeline(workspaceId, { type: "company", id: companyId });
  useRecordTitle(company.data?.name);
  const membership = useMembership(workspaceId);
  const pathname = usePathname();
  const params = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const dismiss = useCallback(() => setToast(null), []);
  const [action, setAction] = useState<CompanyAction | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);
  const [merging, setMerging] = useState(false);
  const [mergeWith, setMergeWith] = useState<string>();
  useMergedRedirect(workspaceId, "companies", company.data?.mergedIntoId);

  // A company created from the list arrives with ?created=1: confirm it once, then drop the flag from the URL.
  useEffect(() => {
    if (params.get("created") !== "1") return;
    setToast("Company created.");
    setUrl(pathname, "replace");
  }, [params, pathname]);

  const back = (
    <Link href={`/w/${workspaceId}/companies`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Companies
    </Link>
  );

  const failure = failureScope(company);
  if (failure === "load") {
    const missing = !isRecordId(companyId) || (company.error instanceof ApiFailure && company.error.status === 404);
    return (
      <div className="grid max-w-record gap-6">
        {back}
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Company not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may have been removed, or you don't have access to it.</p>
          </div>
        ) : (
          <ErrorState
            message={failureMessage(company.error)}
            requestId={company.error instanceof ApiFailure ? company.error.requestId : undefined}
            onRetry={() => void company.refetch()}
          />
        )}
      </div>
    );
  }
  // A merged record is never shown: the page is on its way to the record it was merged into.
  if (!company.data || !membership.data || company.data.mergedIntoId) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading company" />
        {back}
        <CompanySkeleton />
      </div>
    );
  }

  const data = company.data;
  const me = membership.data;
  const actions = companyActions(me.permissions, data);
  const menuActions = actions.filter((a) => a === "reassign" || a === "archive");
  const canMerge = me.permissions.includes("companies.merge") && !data.archivedAt;
  const canShare = me.permissions.includes("records.share") && !data.archivedAt;
  const owner = data.ownerName
    ? `${data.ownerName}${data.ownerMembershipId === me.membershipId ? " (you)" : ""}`
    : "Unassigned";

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(company.error)} onRetry={() => void company.refetch()} />}
      <MergedFromNotice noun="company" />
      <MergeBanner workspaceId={workspaceId} onDone={setToast} />
      {data.archivedAt && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm"
        >
          <p className="m-0 flex min-w-0 items-start gap-2">
            <Archive className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>
              <strong>This company is archived.</strong> It is hidden from lists and pickers. Linked contacts stay linked.
            </span>
          </p>
          {actions.includes("restore") && <Button onClick={() => setAction("restore")}>Restore company</Button>}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{data.name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {data.ownerName ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="sr-only">Owner: </span>
                <Person name={owner} />
              </span>
            ) : (
              <Badge>Unassigned</Badge>
            )}
            {data.archivedAt && <Badge tone="warning">Archived</Badge>}
            <span>Updated {dateFormat.format(new Date(data.updatedAt))}</span>
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {actions.includes("edit") && <Button onClick={() => setAction("edit")}>Edit</Button>}
          {(menuActions.length > 0 || canMerge || canShare) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} size="icon" aria-label={`More actions for ${data.name}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canMerge && <DropdownMenuItem onSelect={() => setMerging(true)}>Merge…</DropdownMenuItem>}
                {menuActions.includes("reassign") && (
                  <DropdownMenuItem onSelect={() => setAction("reassign")}>Reassign…</DropdownMenuItem>
                )}
                {canShare && <DropdownMenuItem onSelect={() => setSharing(true)}>Share…</DropdownMenuItem>}
                {menuActions.includes("archive") && (
                  <DropdownMenuItem className="text-danger" onSelect={() => setAction("archive")}>
                    Archive…
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <RecordColumns
        rail={
          <>
            <section aria-labelledby="company-details" className="rounded-surface border border-border-subtle bg-surface p-5">
              <h2 id="company-details" className="m-0 mb-4 text-sm font-semibold">
                Details
              </h2>
              <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
                <Fact label="Domain">{data.domain}</Fact>
                <Fact label="Website">
                  {data.website && (
                    <a href={data.website} target="_blank" rel="noopener noreferrer">
                      {data.website}
                    </a>
                  )}
                </Fact>
                <Fact label="Industry">{data.industry}</Fact>
                <Fact label="Lifecycle stage">{stages.label(data.lifecycleStage)}</Fact>
                <Fact label="Phone">{data.phone && <a href={`tel:${data.phone}`}>{formatPhone(data.phone)}</a>}</Fact>
                <Fact label="Address" wide>
                  {data.address && <span className="whitespace-pre-line">{data.address}</span>}
                </Fact>
                <TagFacts workspaceId={workspaceId} tagIds={data.tagIds} />
                <CustomFieldFacts workspaceId={workspaceId} entity="COMPANY" values={data.customFields} />
              </dl>
              <ArchivedCustomFieldFacts workspaceId={workspaceId} entity="COMPANY" values={data.customFields} />
            </section>
            <section aria-labelledby="company-record" className="rounded-surface border border-border-subtle bg-surface p-5">
              <h2 id="company-record" className="m-0 mb-4 text-sm font-semibold">
                Record
              </h2>
              <dl className="m-0 grid gap-4">
                <Fact label="Owner">{owner}</Fact>
                <Fact label="Created">{dateFormat.format(new Date(data.createdAt))}</Fact>
                <Fact label="Last updated">{dateFormat.format(new Date(data.updatedAt))}</Fact>
              </dl>
            </section>
            {me.permissions.includes("tasks.read") && <TasksPanel target={{ type: "company", id: data.id }} targetName={data.name} />}
            {me.permissions.includes("contacts.read") && (
              <CompanyContacts
                workspaceId={workspaceId}
                company={data}
                canCreate={me.permissions.includes("contacts.create")}
                onCreated={setToast}
              />
            )}
          </>
        }
        main={<RecordTabs activity={me.permissions.includes("activities.read") ? <ActivityTimeline target={{ type: "company", id: data.id }} /> : undefined} emails={me.modules.includes("conversations") && emails} files={me.modules.includes("files") && files} email={undefined} />}
      />

      <CompanyActionDialogs
        workspaceId={workspaceId}
        company={data}
        action={action}
        onClose={() => setAction(null)}
        returnFocusTo={more}
        onDone={(message: string, saved?: Company) => {
          setAction(null);
          setToast(message);
          if (!saved) void company.refetch();
        }}
        onMerge={
          canMerge
            ? (otherId) => {
                setAction(null);
                setMergeWith(otherId);
                setMerging(true);
              }
            : undefined
        }
      />
      {canMerge && merging && (
        <MergeDialog
          workspaceId={workspaceId}
          entity="COMPANY"
          record={data}
          open={merging}
          onClose={() => {
            setMerging(false);
            setMergeWith(undefined);
          }}
          returnFocusTo={more}
          initialOtherId={mergeWith}
        />
      )}
      {canShare && (
        <ShareDialog
          workspaceId={workspaceId}
          entity="company"
          recordId={data.id}
          recordName={data.name}
          open={sharing}
          onClose={() => setSharing(false)}
          onDone={setToast}
          returnFocusTo={more}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** The company page before the company arrives. */
export function CompanySkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        actions={
          <>
            <ButtonSkeleton className="w-16" />
            <ButtonSkeleton className="w-(--control-height) px-2.5" />
          </>
        }
      />
      <RecordColumns
        rail={
          <>
            <FactsSkeleton title="Details" labels={["Domain", "Website", "Industry", "Phone", "Address"]} />
            <FactsSkeleton title="Record" labels={["Owner", "Created", "Last updated"]} stacked />
            <TasksPanelSkeleton />
            <div className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-base font-semibold text-ink">Contacts</p>
                <ButtonSkeleton className="w-32" />
              </div>
              <ContactRowsSkeleton />
            </div>
          </>
        }
        main={
          <RecordTabsSkeleton>
            <ActivityCardSkeleton />
          </RecordTabsSkeleton>
        }
      />
    </div>
  );
}
