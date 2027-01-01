"use client";
import { formatPhone } from "@folio/contracts/customers";
import { isCorrection, isFinalLead, leadName, leadTransitions } from "@folio/contracts/leads";
import { Archive, ArrowRightLeft, Check, ChevronLeft, Ellipsis } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Toast } from "../../components/shared/toast";
import { Fact, RecordColumns } from "../../components/shared/record-layout";
import { RecordTabs, RecordTabsSkeleton } from "../../components/shared/record-tabs";
import { Avatar } from "../../components/ui/avatar";
import { Person } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { isRecordId } from "../../lib/record-id";
import { useRecordTitle } from "../../lib/title";
import { setUrl } from "../../lib/url";
import { cn } from "../../lib/cn";
import { ApiFailure, ShareDialog, failureReference, failureScope, failureMessage, useMembership, useWorkspaceId } from "../tenancy/public";
import { ActivityCardSkeleton, ActivityTimeline, TasksPanel, TasksPanelSkeleton, useTimeline } from "../engagement/public";
import { leadsApi, type Lead, type LeadStatus } from "./api";
import { ArchivedCustomFieldFacts, CustomFieldFacts, TagFacts, usePickList } from "../customization/public";
import { statusLabel, statusTone } from "./labels";
import { ConvertLeadDialog } from "./convert-dialog";
import { LeadActionDialogs, leadActions, type LeadAction } from "./lead-actions";
import { useLead, useLeadCommand, useScoring } from "./queries";
import { ScoreButton } from "./score-badge";
import { ButtonSkeleton, FactsSkeleton, RecordHeaderSkeleton } from "../../components/shared/skeletons";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const progress: LeadStatus[] = ["NEW", "CONTACTED", "QUALIFIED"];

/**
 * Lead detail. Open leads show a status control with only the allowed next steps (BR-LEA-013), labelling steps back as
 * corrections; final leads show a read-only banner (BR-LEA-015) with the disqualification reason as text. A Qualified
 * lead offers Convert; a converted lead's banner links to the records it produced (BR-LEA-019).
 */
/** `arrival`: how the lead arrived, given by the route (Acquisition owns it); shown under the details. */
export function LeadDetail({ arrival, consent, emails, files }: { arrival?: ReactNode; consent?: ReactNode; emails?: ReactNode; files?: ReactNode } = {}) {
  const workspaceId = useWorkspaceId();
  const { leadId } = useParams<{ leadId: string }>();
  const lead = useLead(workspaceId, leadId);
  const sources = usePickList(workspaceId, "LEAD_SOURCE");
  const bands = useScoring(workspaceId).data?.models.find((model) => model.status === "ACTIVE")?.bands;
  // Requested with the record, not after it, so the page fills in one step.
  useTimeline(workspaceId, { type: "lead", id: leadId });
  useRecordTitle(lead.data ? leadName(lead.data) : undefined);
  const membership = useMembership(workspaceId);
  const pathname = usePathname();
  const params = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const dismiss = useCallback(() => setToast(null), []);
  const [action, setAction] = useState<LeadAction | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);
  const move = useLeadCommand(workspaceId, ({ target, to }: { target: Lead; to: LeadStatus }) =>
    leadsApi.transition(workspaceId, target, to),
  );

  useEffect(() => {
    if (params.get("created") !== "1") return;
    setToast("Lead created.");
    setUrl(pathname, "replace");
  }, [params, pathname]);

  const back = (
    <Link href={`/w/${workspaceId}/leads`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Leads
    </Link>
  );

  const failure = failureScope(lead);
  if (failure === "load") {
    const missing = !isRecordId(leadId) || (lead.error instanceof ApiFailure && lead.error.status === 404);
    return (
      <div className="grid max-w-record gap-6">
        {back}
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Lead not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may have been removed, or you don't have access to it.</p>
          </div>
        ) : (
          <ErrorState
            message={failureMessage(lead.error)}
            requestId={lead.error instanceof ApiFailure ? lead.error.requestId : undefined}
            onRetry={() => void lead.refetch()}
          />
        )}
      </div>
    );
  }
  if (!lead.data || !membership.data) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading lead" />
        {back}
        <LeadSkeleton />
      </div>
    );
  }

  const data = lead.data;
  const me = membership.data;
  const name = leadName(data);
  const actions = leadActions(me.permissions, data);
  const open = !isFinalLead(data.status);
  const menuActions = actions.filter((a) => a === "archive");
  // The server also checks the role reaches the lead; a converted or archived lead cannot be shared.
  const canShare = me.permissions.includes("records.share") && open && !data.archivedAt;
  const owner = data.ownerName ? `${data.ownerName}${data.ownerMembershipId === me.membershipId ? " (you)" : ""}` : "Unassigned";
  const nextSteps = leadTransitions[data.status].filter((to) => to !== "DISQUALIFIED");
  const moveFailure = move.error;
  const stale = moveFailure instanceof ApiFailure && moveFailure.status === 409;

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(lead.error)} onRetry={() => void lead.refetch()} />}
      {data.archivedAt && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm">
          <p className="m-0 flex min-w-0 items-start gap-2">
            <Archive className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>
              <strong>This lead is archived.</strong> It is hidden from the lead list.
              {data.status === "QUALIFIED" &&
                (actions.includes("restore")
                  ? " Restore it to convert it."
                  : " It must be restored before it can be converted.")}
            </span>
          </p>
          {actions.includes("restore") && <Button onClick={() => setAction("restore")}>Restore lead</Button>}
        </div>
      )}
      {data.status === "DISQUALIFIED" && (
        <div role="status" className="rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm [overflow-wrap:anywhere]">
          <strong>Disqualified:</strong> <span className="whitespace-pre-line">{data.disqualificationReason}</span>
          <span className="mt-1 block text-ink-muted">This lead is read-only. It can still be archived.</span>
        </div>
      )}
      {data.status === "CONVERTED" && (
        <div role="status" className="grid gap-2 rounded-control border border-transparent bg-success-tint p-4 text-sm text-success">
          <p className="m-0">
            <strong>Converted{data.convertedAt ? ` on ${dateFormat.format(new Date(data.convertedAt))}` : ""}.</strong> This lead
            is read-only. It can still be archived.
          </p>
          <p className="m-0 flex flex-wrap gap-x-4 gap-y-1">
            {data.convertedContactId && <Link href={`/w/${workspaceId}/contacts/${data.convertedContactId}`}>Open contact</Link>}
            {data.convertedCompanyId && <Link href={`/w/${workspaceId}/companies/${data.convertedCompanyId}`}>Open company</Link>}
            {data.convertedDealId && <Link href={`/w/${workspaceId}/deals/${data.convertedDealId}`}>Open deal</Link>}
          </p>
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={name} size="lg" />
            <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{name}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <Badge tone={statusTone[data.status]}>{statusLabel[data.status]}</Badge>
            {data.companyName && (data.firstName || data.lastName) && <span className="[overflow-wrap:anywhere]">{data.companyName}</span>}
            {data.source && <span>Source: {sources.label(data.source)}</span>}
            {data.ownerName ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="sr-only">Owner: </span>
                <Person name={owner} />
              </span>
            ) : (
              <Badge>Unassigned</Badge>
            )}
            {data.archivedAt && <Badge tone="warning">Archived</Badge>}
            {bands && (
              <span className="inline-flex items-center gap-2">
                <span aria-hidden="true">Score</span>
                <ScoreButton lead={data} bands={bands} />
              </span>
            )}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          {actions.includes("convert") && (
            <Button variant="primary" onClick={() => setAction("convert")}>
              <ArrowRightLeft aria-hidden="true" />
              Convert…
            </Button>
          )}
          {actions.includes("edit") && <Button onClick={() => setAction("edit")}>Edit</Button>}
          {actions.includes("assign") && (
            <Button onClick={() => setAction("assign")}>{data.ownerMembershipId ? "Reassign…" : "Assign…"}</Button>
          )}
          {(menuActions.length > 0 || canShare) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} size="icon" aria-label={`More actions for ${name}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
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

      {open && (
        <section aria-labelledby="lead-status" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <h2 id="lead-status" className="m-0 text-base font-semibold">
              Status
            </h2>
            <ol aria-label="Lead progress" className="m-0 flex list-none flex-wrap gap-5 p-0">
              {progress.map((step, index) => {
                const reached = progress.indexOf(data.status) >= index;
                return (
                  <li key={step} aria-current={data.status === step ? "step" : undefined} className="flex items-center gap-2 text-sm font-medium">
                    <span
                      className={cn(
                        "inline-flex size-4 items-center justify-center rounded-full border-2 border-border",
                        reached && "border-action bg-action text-on-brand",
                      )}
                      aria-hidden="true"
                    >
                      {reached && <Check className="size-3" />}
                    </span>
                    {statusLabel[step]}
                  </li>
                );
              })}
            </ol>
          </div>
          {moveFailure !== null && (
            <ErrorState
              tone={stale ? "warning" : "danger"}
              message={
                stale
                  ? "This lead changed since you loaded it, so its status was not changed. The latest version is shown."
                  : failureMessage(moveFailure)
              }
              requestId={moveFailure instanceof ApiFailure ? moveFailure.requestId : undefined}
            />
          )}
          {actions.includes("edit") && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-ink-muted">Move to:</span>
              {nextSteps.map((to) => (
                <Button
                  key={to}
                  disabled={move.isPending}
                  onClick={() =>
                    move.mutate(
                      { target: data, to },
                      {
                        onSuccess: () => setToast(`Status changed to ${statusLabel[to]}.`),
                        onError: () => void lead.refetch(),
                      },
                    )
                  }
                >
                  {isCorrection(data.status, to) ? `Back to ${statusLabel[to]} (correction)` : statusLabel[to]}
                </Button>
              ))}
              {actions.includes("disqualify") && (
                <Button variant="ghost" className="text-danger" disabled={move.isPending} onClick={() => setAction("disqualify")}>
                  Disqualify…
                </Button>
              )}
            </div>
          )}
        </section>
      )}

      <RecordColumns
        rail={
          <>
          <section aria-labelledby="lead-details" className="rounded-surface border border-border-subtle bg-surface p-5">
            <h2 id="lead-details" className="m-0 mb-4 text-sm font-semibold">
              Details
            </h2>
            <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
              <Fact label="First name">{data.firstName}</Fact>
              <Fact label="Last name">{data.lastName}</Fact>
              <Fact label="Company name">{data.companyName}</Fact>
              <Fact label="Source">{sources.label(data.source)}</Fact>
              <Fact label="Email">{data.email && <a href={`mailto:${data.email}`}>{data.email}</a>}</Fact>
              <Fact label="Phone">{data.phone && <a href={`tel:${data.phone}`}>{formatPhone(data.phone)}</a>}</Fact>
              <TagFacts workspaceId={workspaceId} tagIds={data.tagIds} />
              <CustomFieldFacts workspaceId={workspaceId} entity="LEAD" values={data.customFields} />
              <Fact label="Owner">{owner}</Fact>
              <Fact label="Created">{dateFormat.format(new Date(data.createdAt))}</Fact>
              <Fact label="Last updated">{dateFormat.format(new Date(data.updatedAt))}</Fact>
            </dl>
            <ArchivedCustomFieldFacts workspaceId={workspaceId} entity="LEAD" values={data.customFields} />
          </section>
          {arrival}
          {me.permissions.includes("tasks.read") && <TasksPanel target={{ type: "lead", id: data.id }} targetName={name} />}
          {/* Archiving, restoring and converting decide whether consent may be changed, so it is asked again. */}
          <Fragment key={`${data.archivedAt} ${data.convertedContactId}`}>{consent}</Fragment>
          </>
        }
        main={<RecordTabs activity={me.permissions.includes("activities.read") ? <ActivityTimeline target={{ type: "lead", id: data.id }} /> : undefined} emails={me.modules.includes("conversations") && emails} files={me.modules.includes("files") && files} email={data.email} />}
      />


      <LeadActionDialogs
        workspaceId={workspaceId}
        lead={data}
        action={action}
        onClose={() => setAction(null)}
        returnFocusTo={more}
        onDone={(message: string, saved?: Lead) => {
          setAction(null);
          setToast(message);
          move.reset();
          if (!saved) void lead.refetch();
        }}
      />
      <ConvertLeadDialog
        workspaceId={workspaceId}
        lead={data}
        open={action === "convert"}
        onClose={() => setAction(null)}
        onDone={() => {
          setAction(null);
          setToast("Lead converted.");
          void lead.refetch();
        }}
        onRefused={(message) => {
          setAction(null);
          setToast(message);
          void lead.refetch();
        }}
      />
      {canShare && (
        <ShareDialog
          workspaceId={workspaceId}
          entity="lead"
          recordId={data.id}
          recordName={name}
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

/** The lead page before the lead arrives: title, status steps, facts and activity, laid out as they will be. */
export function LeadSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        avatar
        actions={
          <>
            <ButtonSkeleton primary className="w-28" />
            <ButtonSkeleton className="w-16" />
            <ButtonSkeleton />
          </>
        }
      />
      <div className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <p className="m-0 text-base font-semibold text-ink">Status</p>
          <div className="flex flex-wrap gap-5">
            {progress.map((step) => (
              <span key={step} className="flex items-center gap-2 text-sm font-medium text-ink-muted">
                <span className="size-4 rounded-full border-2 border-border" />
                {statusLabel[step]}
              </span>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-ink-muted">Move to:</span>
          <ButtonSkeleton />
          <ButtonSkeleton />
        </div>
      </div>
      <RecordColumns
        rail={
          <>
            <FactsSkeleton
              title="Details"
              labels={["First name", "Last name", "Company name", "Source", "Email", "Phone", "Owner", "Created", "Last updated"]}
            />
            <TasksPanelSkeleton />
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
