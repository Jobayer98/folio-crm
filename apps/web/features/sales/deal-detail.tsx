"use client";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { dealContactLimit } from "@folio/contracts/sales";
import { Archive, ChevronLeft, Ellipsis, Star, X } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Tabs, type TabItem } from "../../components/shared/tabs";
import { Toast } from "../../components/shared/toast";
import { Fact, RecordColumns } from "../../components/shared/record-layout";
import { RecordTabs, RecordTabsSkeleton } from "../../components/shared/record-tabs";
import { Person } from "../../components/shared/person";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { isRecordId } from "../../lib/record-id";
import { useRecordTitle } from "../../lib/title";
import { setUrl } from "../../lib/url";
import { cn } from "../../lib/cn";
import { ContactPicker, ReassignDialog } from "../customers/public";
import { ArchivedCustomFieldFacts, CustomFieldFacts, TagFacts } from "../customization/public";
import { ApiFailure, ShareDialog, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { ActivityCardSkeleton, ActivityTimeline, TasksPanel, TasksPanelSkeleton, useTimeline } from "../engagement/public";
import { dealsApi, type Deal, type DealContact, type DealHistoryEntry } from "./api";
import { DealFormDialog } from "./deal-form";
import { categoryTone, dealFailure, formatMoney, stageLabel } from "./labels";
import { useDeal, useDealCommand, useDealHistory, usePipelines } from "./queries";
import { StageDialog, type StageMode } from "./stage-dialog";
import { BadgeSkeleton, ButtonSkeleton, FactsSkeleton, MenuSkeleton, RecordHeaderSkeleton, TextSkeleton, times, widthAt } from "../../components/shared/skeletons";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const timeFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hourCycle: "h12" });
/** A history time on the 12-hour clock with capital AM and PM, as in the mockups: "7 Dec 2026, 11:04 AM". */
const formatTime = (iso: string) =>
  timeFormat
    .formatToParts(new Date(iso))
    .map((part) => (part.type === "dayPeriod" ? part.value.toUpperCase() : part.value))
    .join("");
/** A calendar date (YYYY-MM-DD) shown as that day everywhere, whatever the viewer's time zone. */
const formatDay = (day: string) => dateFormat.format(new Date(`${day}T12:00:00Z`));

type Action = "edit" | "reassign" | "archive" | "restore" | StageMode;
type Tab = "overview" | "history";
const sections: ReadonlyArray<TabItem<Tab>> = [
  { id: "overview", label: "Overview" },
  { id: "history", label: "History" },
];

/**
 * Deal detail: summary and edit, owner, company and contacts with the primary marker, archive and restore, the stage
 * control (move, close, reopen) and the history tab. Every value is plain text. An archived deal is restored before its
 * stage changes.
 */
export function DealDetail({ emails, files, quotes }: { emails?: ReactNode; files?: ReactNode; quotes?: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const { dealId } = useParams<{ dealId: string }>();
  const deal = useDeal(workspaceId, dealId);
  // Requested with the record, not after it, so the page fills in one step.
  useTimeline(workspaceId, { type: "deal", id: dealId });
  useRecordTitle(deal.data?.title);
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const pipelines = usePipelines(workspaceId);
  const pathname = usePathname();
  const params = useSearchParams();
  const tab: Tab = params.get("tab") === "history" ? "history" : "overview";
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const dismiss = useCallback(() => setToast(null), []);
  const [action, setAction] = useState<Action | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);

  const reassign = useDealCommand(workspaceId, ({ target, owner }: { target: Deal; owner: string | null }) =>
    dealsApi.update(workspaceId, target.id, { expectedVersion: target.version, ownerMembershipId: owner }),
  );
  const archive = useDealCommand(workspaceId, async (target: Deal) => {
    await dealsApi.archive(workspaceId, target);
    return undefined;
  });
  const restore = useDealCommand(workspaceId, (target: Deal) => dealsApi.restore(workspaceId, target));

  useEffect(() => {
    if (params.get("created") !== "1") return;
    setToast("Deal created.");
    setUrl(pathname, "replace");
  }, [params, pathname]);

  const back = (
    <Link href={`/w/${workspaceId}/deals`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Deals
    </Link>
  );

  const failure = failureScope(deal);
  if (failure === "load") {
    const missing = !isRecordId(dealId) || (deal.error instanceof ApiFailure && deal.error.status === 404);
    const problem = dealFailure(deal.error);
    return (
      <div className="grid max-w-record gap-6">
        {back}
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Deal not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may have been removed, or you don't have access to it.</p>
          </div>
        ) : (
          <ErrorState message={problem?.message ?? ""} requestId={problem?.requestId} onRetry={() => void deal.refetch()} />
        )}
      </div>
    );
  }
  if (!deal.data || !membership.data || !settings.data) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading deal" />
        {back}
        <DealSkeleton />
      </div>
    );
  }

  const data = deal.data;
  const me = membership.data;
  const currency = settings.data.currency;
  const can = (permission: string) => me.permissions.includes(permission);
  const owner = data.ownerName ? `${data.ownerName}${data.ownerMembershipId === me.membershipId ? " (you)" : ""}` : "Unassigned";
  const archived = data.archivedAt !== null;
  const closed = data.closedAt !== null;
  const canShare = can("records.share") && !archived;
  const changesStage = can("deals.update") && !archived;
  const pipeline = pipelines.data?.find((p) => p.id === data.pipeline.id);
  // The stage buttons wait for the stages; if they fail to load, the dialog says so and offers a retry.
  const stagesPending = pipelines.isPending;
  const stageMode = action === "move" || action === "close" || action === "reopen" ? action : null;
  const showTab = (next: Tab) => setUrl(next === "history" ? `${pathname}?tab=history` : pathname, "replace");
  const done = (message: string) => {
    setAction(null);
    setToast(message);
  };

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(deal.error)} onRetry={() => void deal.refetch()} />}
      {archived && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm">
          <p className="m-0 flex min-w-0 items-start gap-2">
            <Archive className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>
              <strong>This deal is archived.</strong> It is hidden from the deal list and the board.
            </span>
          </p>
          {can("deals.archive") && <Button onClick={() => setAction("restore")}>Restore deal</Button>}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{data.title}</h1>
          <p className="m-0 text-2xl font-semibold text-ink tabular-nums [overflow-wrap:anywhere]">{formatMoney(data.amount, currency)}</p>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <StageBadge stage={data.stage} />
            <span className="[overflow-wrap:anywhere]">
              {data.pipeline.name}
              {data.pipeline.archived && " (archived pipeline)"}
            </span>
            {data.ownerName ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="sr-only">Owner: </span>
                <Person name={owner} />
              </span>
            ) : (
              <Badge>Unassigned</Badge>
            )}
            {archived && <Badge tone="warning">Archived</Badge>}
          </div>
        </div>
        <div className="flex max-w-full min-w-0 flex-wrap gap-2">
          {changesStage && !closed && (
            <>
              <Button disabled={stagesPending} onClick={() => setAction("move")}>
                Move…
              </Button>
              <Button variant="primary" disabled={stagesPending} onClick={() => setAction("close")}>
                Close…
              </Button>
            </>
          )}
          {changesStage && closed && (
            <Button variant="primary" disabled={stagesPending} onClick={() => setAction("reopen")}>
              Reopen…
            </Button>
          )}
          {can("deals.update") && <Button onClick={() => setAction("edit")}>Edit</Button>}
          {can("deals.reassign") && (
            <Button onClick={() => setAction("reassign")}>{data.ownerMembershipId ? "Reassign…" : "Assign…"}</Button>
          )}
          {((can("deals.archive") && !archived) || canShare) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} size="icon" aria-label={`More actions for ${data.title}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canShare && <DropdownMenuItem onSelect={() => setSharing(true)}>Share…</DropdownMenuItem>}
                {can("deals.archive") && !archived && (
                  <DropdownMenuItem className="text-danger" onSelect={() => setAction("archive")}>
                    Archive…
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </div>

      <Tabs idPrefix="deal" label="Deal sections" tabs={sections} value={tab} onChange={showTab} />

      {tab === "overview" ? (
        <div id="deal-panel-overview" role="tabpanel" aria-labelledby="deal-tab-overview" className="grid gap-5">
          <RecordColumns
            rail={
              <>
                <section aria-labelledby="deal-details" className="rounded-surface border border-border-subtle bg-surface p-5">
                  <h2 id="deal-details" className="m-0 mb-4 text-sm font-semibold">
                    Details
                  </h2>
                  <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
                    <Fact label="Amount">{formatMoney(data.amount, currency)}</Fact>
                    <Fact label="Stage">
                      {data.stage.name} · {data.stage.probability} %{data.stage.archived && " (archived stage)"}
                    </Fact>
                    <Fact label="Company">
                      {data.company &&
                        (data.company.restricted ? (
                          <span className="text-ink-muted">Restricted company</span>
                        ) : (
                          <>
                            <Link href={`/w/${workspaceId}/companies/${data.company.id}`}>{data.company.name}</Link>
                            {data.company.archived && " (archived)"}
                          </>
                        ))}
                    </Fact>
                    <Fact label="Expected close date">{data.expectedCloseDate && formatDay(data.expectedCloseDate)}</Fact>
                    <TagFacts workspaceId={workspaceId} tagIds={data.tagIds} />
                    <CustomFieldFacts workspaceId={workspaceId} entity="DEAL" values={data.customFields} />
                    <Fact label="Owner">{owner}</Fact>
                    {data.closedAt && <Fact label="Closed">{dateFormat.format(new Date(data.closedAt))}</Fact>}
                    {data.closingAmount && <Fact label="Closing amount">{formatMoney(data.closingAmount, currency)}</Fact>}
                    {data.lostReason && (
                      <Fact label="Loss reason">
                        <span className="whitespace-pre-line">{data.lostReason}</span>
                      </Fact>
                    )}
                    <Fact label="Created">{dateFormat.format(new Date(data.createdAt))}</Fact>
                    <Fact label="Last updated">{dateFormat.format(new Date(data.updatedAt))}</Fact>
                  </dl>
                  <ArchivedCustomFieldFacts workspaceId={workspaceId} entity="DEAL" values={data.customFields} />
                </section>
                {can("tasks.read") && <TasksPanel target={{ type: "deal", id: data.id }} targetName={data.title} wonAt={data.stage.category === "WON" ? data.closedAt : null} />}
                {quotes}
                <DealContacts workspaceId={workspaceId} deal={data} canEdit={can("deals.update")} onToast={setToast} />
              </>
            }
            main={<RecordTabs activity={can("activities.read") ? <ActivityTimeline target={{ type: "deal", id: data.id }} /> : undefined} emails={me.modules.includes("conversations") && emails} files={me.modules.includes("files") && files} email={undefined} />}
          />
        </div>
      ) : (
        <div id="deal-panel-history" role="tabpanel" aria-labelledby="deal-tab-history">
          <DealHistory workspaceId={workspaceId} dealId={data.id} currency={currency} />
        </div>
      )}

      <StageDialog
        workspaceId={workspaceId}
        deal={data}
        pipeline={pipeline}
        stagesFailed={pipelines.isError ? () => void pipelines.refetch() : null}
        currency={currency}
        mode={stageMode}
        onClose={() => setAction(null)}
        onDone={done}
      />
      <DealFormDialog
        workspaceId={workspaceId}
        deal={data}
        pipelines={[]}
        open={action === "edit"}
        onOpenChange={(open) => !open && setAction(null)}
        onSaved={() => done("Deal saved.")}
      />
      <ReassignDialog
        workspaceId={workspaceId}
        noun="deal"
        name={data.title}
        ownerMembershipId={data.ownerMembershipId}
        ownerName={data.ownerName}
        open={action === "reassign"}
        onClose={() => setAction(null)}
        verb={data.ownerMembershipId ? "Reassign" : "Assign"}
        save={{
          mutate: (ownerId, options) => reassign.mutate({ target: data, owner: ownerId }, options),
          reset: reassign.reset,
          isPending: reassign.isPending,
          error: reassign.error,
        }}
        onDone={() => done(data.ownerMembershipId ? "Deal reassigned." : "Deal assigned.")}
      />
      <ConfirmDialog
        open={action === "archive"}
        onOpenChange={(open) => {
          if (open) return;
          setAction(null);
          archive.reset();
        }}
        title={`Archive ${data.title}?`}
        description="It will be hidden from the deal list and the board. Its history is kept, and you can restore it later."
        confirmLabel="Archive deal"
        pendingLabel="Archiving…"
        pending={archive.isPending}
        error={dealFailure(archive.error)}
        returnFocusTo={more}
        onConfirm={() => archive.mutate(data, { onSuccess: () => done("Deal archived.") })}
      />
      <Dialog
        open={action === "restore"}
        onOpenChange={(open) => {
          if (open || restore.isPending) return;
          setAction(null);
          restore.reset();
        }}
      >
        <DialogContent title={`Restore ${data.title}?`} description="It will appear in the deal list and on the board again.">
          {restore.error !== null && (
            <ErrorState message={dealFailure(restore.error)?.message ?? ""} requestId={dealFailure(restore.error)?.requestId} />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={restore.isPending}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" pending={restore.isPending} pendingLabel="Restoring…" onClick={() => restore.mutate(data, { onSuccess: () => done("Deal restored.") })}>
              Restore deal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {canShare && (
        <ShareDialog
          workspaceId={workspaceId}
          entity="deal"
          recordId={data.id}
          recordName={data.title}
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

/** The stage in words and colour; an archived stage keeps its name and is marked. */
function StageBadge({ stage }: { stage: Deal["stage"] }) {
  return (
    <Badge tone={categoryTone[stage.category]} className="max-w-full truncate">
      {stageLabel(stage)}
      {stage.archived && " (archived)"}
    </Badge>
  );
}

/**
 * A deal's contacts (BR-SAL-017): the primary one first and marked, restricted ones without a name. Adding, making
 * primary and removing are commands on the deal's version; a conflict shows the latest contacts.
 */
function DealContacts({
  workspaceId,
  deal,
  canEdit,
  onToast,
}: {
  workspaceId: string;
  deal: Deal;
  canEdit: boolean;
  onToast: (message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<DealContact | null>(null);
  const put = useDealCommand(workspaceId, ({ contactId, isPrimary, label }: { contactId: string; isPrimary: boolean; label: string | null }) =>
    dealsApi.putContact(workspaceId, deal, contactId, isPrimary, label),
  );
  const remove = useDealCommand(workspaceId, async (contactId: string) => {
    await dealsApi.removeContact(workspaceId, deal, contactId);
    return undefined;
  });
  const problem = dealFailure(put.error);
  const full = deal.contacts.length >= dealContactLimit;
  const name = (contact: DealContact) => (contact.restricted ? "Restricted contact" : (contact.name ?? ""));

  return (
    <section aria-labelledby="deal-contacts" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="deal-contacts" className="m-0 text-base font-semibold">
          Contacts
        </h2>
        {canEdit && (
          <Button size="sm" disabled={full} onClick={() => setAdding(true)}>
            Add contact
          </Button>
        )}
      </div>
      {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
      {full && canEdit && <p className="m-0 text-sm text-ink-muted">A deal has at most {dealContactLimit} contacts.</p>}
      {deal.contacts.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No contacts on this deal yet.</p>
      ) : (
        <ul className="m-0 grid list-none gap-0 p-0">
          {deal.contacts.map((contact) => (
            <li key={contact.contactId} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle py-3 first:border-t-0 first:pt-0">
              <div className="grid min-w-0 flex-[1_1_12rem] gap-0.5">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  {contact.restricted ? (
                    <span className="text-ink-muted">Restricted contact</span>
                  ) : (
                    <Link href={`/w/${workspaceId}/contacts/${contact.contactId}`} className="record-link">
                      {contact.name}
                    </Link>
                  )}
                  {contact.isPrimary && (
                    <Badge tone="accent">
                      <Star className="mr-1 size-3 fill-current" aria-hidden="true" />
                      Primary
                    </Badge>
                  )}
                  {contact.archived && <Badge tone="warning">Archived</Badge>}
                </span>
                {contact.relationshipLabel && <span className="text-sm text-ink-muted [overflow-wrap:anywhere]">{contact.relationshipLabel}</span>}
              </div>
              {canEdit && (
                <span className="flex shrink-0 gap-1">
                  {!contact.isPrimary && !contact.restricted && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={put.isPending}
                      onClick={() =>
                        put.mutate(
                          { contactId: contact.contactId, isPrimary: true, label: contact.relationshipLabel },
                          { onSuccess: () => onToast(`${name(contact)} is now the primary contact.`) },
                        )
                      }
                    >
                      Make primary
                    </Button>
                  )}
                  {!contact.restricted && (
                    <Button variant="ghost" size="icon" className="size-8" aria-label={`Remove ${name(contact)}`} onClick={() => setRemoving(contact)}>
                      <X aria-hidden="true" />
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddContactDialog
        workspaceId={workspaceId}
        deal={deal}
        open={adding}
        onClose={() => setAdding(false)}
        onDone={(message) => {
          setAdding(false);
          onToast(message);
        }}
      />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (open) return;
          setRemoving(null);
          remove.reset();
        }}
        title={`Remove ${removing ? name(removing) : ""} from this deal?`}
        description="The contact itself is kept. You can add it to the deal again."
        confirmLabel="Remove contact"
        pendingLabel="Removing…"
        pending={remove.isPending}
        error={dealFailure(remove.error)}
        onConfirm={() =>
          removing &&
          remove.mutate(removing.contactId, {
            onSuccess: () => {
              onToast(`${name(removing)} removed from the deal.`);
              setRemoving(null);
            },
          })
        }
      />
    </section>
  );
}

function AddContactDialog({
  workspaceId,
  deal,
  open,
  onClose,
  onDone,
}: {
  workspaceId: string;
  deal: Deal;
  open: boolean;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const [contactId, setContactId] = useState("");
  const [contactName, setContactName] = useState("");
  const [primary, setPrimary] = useState(false);
  const [label, setLabel] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const put = useDealCommand(workspaceId, () =>
    dealsApi.putContact(workspaceId, deal, contactId, primary, label.trim() ? label.trim() : null),
  );
  const { reset } = put;
  useEffect(() => {
    if (!open) return;
    setContactId("");
    setContactName("");
    setPrimary(deal.contacts.length === 0);
    setLabel("");
    setFieldError(undefined);
    reset();
  }, [open, deal.contacts.length, reset]);
  const problem = dealFailure(put.error);
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !put.isPending && onClose()}>
      <DialogContent title="Add a contact" description={`To ${deal.title}`}>
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!contactId) {
              setFieldError("Choose a contact.");
              return;
            }
            put.mutate(undefined, { onSuccess: () => onDone(`${contactName} added to the deal.`) });
          }}
        >
          {problem && <ErrorState tone={problem.stale ? "warning" : "danger"} message={problem.message} requestId={problem.requestId} />}
          <fieldset disabled={put.isPending} className="m-0 grid min-w-0 gap-5 border-0 p-0">
            <ContactPicker
              workspaceId={workspaceId}
              id="deal-contact"
              label="Contact"
              required
              value={contactId}
              exclude={deal.contacts.map((c) => c.contactId)}
              onChange={(next, name) => {
                setContactId(next);
                setContactName(name);
                setFieldError(undefined);
              }}
              error={fieldError}
            />
            <div className="field">
              <label htmlFor="deal-contact-label">Role on this deal</label>
              <div className="field-control">
                <Input
                  id="deal-contact-label"
                  maxLength={100}
                  autoComplete="off"
                  value={label}
                  aria-describedby="deal-contact-label-hint"
                  onChange={(event) => setLabel(event.target.value)}
                />
              </div>
              <span className="field-hint" id="deal-contact-label-hint">
                Optional, such as Decision maker or Champion.
              </span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Checkbox id="deal-contact-primary" checked={primary} onCheckedChange={(next) => setPrimary(next === true)} />
              <label htmlFor="deal-contact-primary">Primary contact for this deal</label>
            </div>
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={put.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={put.isPending} pendingLabel="Adding…">
              Add contact
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const kindLabel: Record<DealHistoryEntry["kind"], string> = {
  CREATED: "Created",
  AMOUNT_CHANGED: "Amount changed",
  STAGE_CHANGED: "Stage changed",
  WON: "Won",
  LOST: "Lost",
  REOPENED: "Reopened",
};

/** The deal's history, oldest first (BR-SAL-024): what changed, the stage and probability at that moment, who and when. */
function DealHistory({ workspaceId, dealId, currency }: { workspaceId: string; dealId: string; currency: string }) {
  const history = useDealHistory(workspaceId, dealId, true);
  const problem = dealFailure(history.error);
  if (problem) return <ErrorState message={problem.message} requestId={problem.requestId} onRetry={() => void history.refetch()} />;
  if (!history.data) {
    return (
      <div className="grid gap-3" aria-busy="true">
        <LoadingStatus label="Loading history" />
        <HistorySkeleton />
      </div>
    );
  }
  const entries = history.data.pages.flatMap((page) => page.data);
  const stageName = (stage: { name: string; archived: boolean }) => `${stage.name}${stage.archived ? " (archived)" : ""}`;
  return (
    <section aria-labelledby="deal-history" className="grid gap-4">
      <h2 id="deal-history" className="sr-only">
        History
      </h2>
      <ol className="m-0 grid list-none gap-0 p-0">
        {entries.map((entry) => (
          <li key={entry.sequence} className="grid gap-1 border-l-2 border-border-subtle py-3 pl-4">
            <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-sm">
              <strong className="font-semibold">{kindLabel[entry.kind]}</strong>
              <span className="text-ink-muted">
                {entry.fromStage ? `${stageName(entry.fromStage)} → ` : ""}
                {stageName(entry.toStage)} · {entry.toProbability} %
              </span>
            </p>
            <p className="m-0 text-sm tabular-nums [overflow-wrap:anywhere]">
              {entry.previousAmount !== null
                ? `${formatMoney(entry.previousAmount, currency)} → ${formatMoney(entry.amount, currency)}`
                : formatMoney(entry.amount, currency)}
              {entry.closingAmount !== null && ` · closed at ${formatMoney(entry.closingAmount, currency)}`}
            </p>
            {entry.lostReason !== null && (
              <p className="m-0 text-sm whitespace-pre-line [overflow-wrap:anywhere]">
                <span className="text-ink-muted">Reason: </span>
                {entry.lostReason}
              </p>
            )}
            <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">
              {entry.changedBy ? (entry.changedBy.name ?? "A former member") : "System"} · <time dateTime={entry.changedAt}>{formatTime(entry.changedAt)}</time>
            </p>
          </li>
        ))}
      </ol>
      {history.hasNextPage && (
        <div>
          <Button pending={history.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void history.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
    </section>
  );
}

/** The deal page before the deal arrives: title and amount, the two tabs, then the overview. */
export function DealSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        amount
        actions={
          <>
            <ButtonSkeleton className="w-20" />
            <ButtonSkeleton primary className="w-20" />
            <ButtonSkeleton className="w-16" />
            <ButtonSkeleton />
          </>
        }
      />
      <div className="flex gap-1 border-b border-border-subtle">
        {["Overview", "History"].map((label, place) => (
          <span
            key={label}
            className={cn(
              "-mb-px inline-flex h-10 items-center border-b-2 border-transparent px-3 text-sm font-medium text-ink-muted",
              place === 0 && "border-action text-ink",
            )}
          >
            {label}
          </span>
        ))}
      </div>
      <RecordColumns
        rail={
          <>
            <FactsSkeleton title="Details" labels={["Amount", "Stage", "Company", "Expected close date", "Owner", "Created", "Last updated"]} />
            <TasksPanelSkeleton />
            <div className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-base font-semibold text-ink">Contacts</p>
                <ButtonSkeleton small className="w-28" />
              </div>
              <div className="grid">
                {times(2).map((row) => (
                  <div key={row} className="flex items-center gap-3 border-t border-border-subtle py-3 first:border-t-0 first:pt-0">
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <div className="flex items-center gap-2">
                        <TextSkeleton className={widthAt(row + 3)} />
                        {row === 0 && <BadgeSkeleton />}
                      </div>
                      <TextSkeleton className="w-28" />
                    </div>
                    <MenuSkeleton />
                  </div>
                ))}
              </div>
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

/** History entries beside their line: what changed, the amount, then who and when. */
function HistorySkeleton() {
  return (
    <div aria-hidden="true" className="grid">
      {times(3).map((row) => (
        <div key={row} className="grid gap-1 border-l-2 border-border-subtle py-3 pl-4">
          <div className="flex flex-wrap gap-2">
            <TextSkeleton className="w-24" />
            <TextSkeleton className={widthAt(row)} />
          </div>
          <TextSkeleton className="w-28" />
          <TextSkeleton line="h-4" className="w-48" />
        </div>
      ))}
    </div>
  );
}
