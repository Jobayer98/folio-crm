"use client";
import { ArchivedCustomFieldFacts, CustomFieldFacts, TagFacts, usePickList } from "../customization/public";
import { contactName, formatPhone } from "@folio/contracts/customers";
import { Archive, ChevronLeft, Ellipsis } from "lucide-react";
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
import type { Contact } from "./api";
import { ContactActionDialogs, contactActions, type ContactAction } from "./contact-actions";
import { ContactCompany } from "./contact-company";
import { useContact } from "./queries";
import { MergeBanner, MergeDialog, MergedFromNotice, useMergedRedirect } from "./merge-dialog";
import { ButtonSkeleton, FactsSkeleton, RecordHeaderSkeleton } from "../../components/shared/skeletons";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Contact detail. The company shows per BR-CUS-020; values render as text and long values wrap.
 */
export function ContactDetail({ consent, emails, files }: { consent?: ReactNode; emails?: ReactNode; files?: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const { contactId } = useParams<{ contactId: string }>();
  const contact = useContact(workspaceId, contactId);
  // Requested with the record, not after it, so the page fills in one step.
  useTimeline(workspaceId, { type: "contact", id: contactId });
  useRecordTitle(contact.data ? contactName(contact.data) : undefined);
  const membership = useMembership(workspaceId);
  const pathname = usePathname();
  const params = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const dismiss = useCallback(() => setToast(null), []);
  const [action, setAction] = useState<ContactAction | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);
  const [merging, setMerging] = useState(false);
  const [mergeWith, setMergeWith] = useState<string>();
  useMergedRedirect(workspaceId, "contacts", contact.data?.mergedIntoId);

  // A contact created elsewhere arrives with ?created=1: confirm it once, then drop the flag from the URL.
  useEffect(() => {
    if (params.get("created") !== "1") return;
    setToast("Contact created.");
    setUrl(pathname, "replace");
  }, [params, pathname]);

  const back = (
    <Link href={`/w/${workspaceId}/contacts`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Contacts
    </Link>
  );

  const failure = failureScope(contact);
  if (failure === "load") {
    const missing = !isRecordId(contactId) || (contact.error instanceof ApiFailure && contact.error.status === 404);
    return (
      <div className="grid max-w-record gap-6">
        {back}
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
            <h1 className="m-0 text-base font-semibold">Contact not found</h1>
            <p className="m-0 text-sm text-ink-muted">It may have been removed, or you don't have access to it.</p>
          </div>
        ) : (
          <ErrorState
            message={failureMessage(contact.error)}
            requestId={contact.error instanceof ApiFailure ? contact.error.requestId : undefined}
            onRetry={() => void contact.refetch()}
          />
        )}
      </div>
    );
  }
  // A merged record is never shown: the page is on its way to the record it was merged into.
  if (!contact.data || !membership.data || contact.data.mergedIntoId) {
    return (
      <div className="grid max-w-record grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading contact" />
        {back}
        <ContactSkeleton />
      </div>
    );
  }

  const data = contact.data;
  const me = membership.data;
  const name = contactName(data);
  const actions = contactActions(me.permissions, data);
  const menuActions = actions.filter((a) => a === "reassign" || a === "archive");
  const canMerge = me.permissions.includes("contacts.merge") && !data.archivedAt;
  const canShare = me.permissions.includes("records.share") && !data.archivedAt;
  const owner = data.ownerName
    ? `${data.ownerName}${data.ownerMembershipId === me.membershipId ? " (you)" : ""}`
    : "Unassigned";

  return (
    <div className="grid max-w-record min-w-0 gap-6">
      {back}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(contact.error)} onRetry={() => void contact.refetch()} />}
      <MergedFromNotice noun="contact" />
      <MergeBanner workspaceId={workspaceId} onDone={setToast} />
      {data.archivedAt && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm"
        >
          <p className="m-0 flex min-w-0 items-start gap-2">
            <Archive className="mt-0.5 size-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>
              <strong>This contact is archived.</strong> It is hidden from lists and pickers, and its email address is
              free for another contact.
            </span>
          </p>
          {actions.includes("restore") && <Button onClick={() => setAction("restore")}>Restore contact</Button>}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={name} size="lg" />
            <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{name}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {data.jobTitle && <span className="[overflow-wrap:anywhere]">{data.jobTitle}</span>}
            {(data.companyId || data.companyRestricted) && (
              <span className="[overflow-wrap:anywhere]">
                <ContactCompany workspaceId={workspaceId} contact={data} />
              </span>
            )}
            {data.ownerName ? (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span className="sr-only">Owner: </span>
                <Person name={owner} />
              </span>
            ) : (
              <Badge>Unassigned</Badge>
            )}
            {data.archivedAt && <Badge tone="warning">Archived</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {actions.includes("edit") && <Button onClick={() => setAction("edit")}>Edit</Button>}
          {(menuActions.length > 0 || canMerge || canShare) && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} size="icon" aria-label={`More actions for ${name}`}>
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
            <section aria-labelledby="contact-details" className="rounded-surface border border-border-subtle bg-surface p-5">
              <h2 id="contact-details" className="m-0 mb-4 text-sm font-semibold">
                Details
              </h2>
              <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2 xl:grid-cols-1">
                <Fact label="First name">{data.firstName}</Fact>
                <Fact label="Last name">{data.lastName}</Fact>
                <Fact label="Email">{data.email && <a href={`mailto:${data.email}`}>{data.email}</a>}</Fact>
                <Fact label="Phone">{data.phone && <a href={`tel:${data.phone}`}>{formatPhone(data.phone)}</a>}</Fact>
                <Fact label="Job title">{data.jobTitle}</Fact>
                <Fact label="Lifecycle stage">{stages.label(data.lifecycleStage)}</Fact>
                <Fact label="Company">
                  {(data.companyId || data.companyRestricted) && <ContactCompany workspaceId={workspaceId} contact={data} />}
                </Fact>
                <TagFacts workspaceId={workspaceId} tagIds={data.tagIds} />
                <CustomFieldFacts workspaceId={workspaceId} entity="CONTACT" values={data.customFields} />
              </dl>
              <ArchivedCustomFieldFacts workspaceId={workspaceId} entity="CONTACT" values={data.customFields} />
            </section>
            <section aria-labelledby="contact-record" className="rounded-surface border border-border-subtle bg-surface p-5">
              <h2 id="contact-record" className="m-0 mb-4 text-sm font-semibold">
                Record
              </h2>
              <dl className="m-0 grid gap-4">
                <Fact label="Owner">{owner}</Fact>
                <Fact label="Created">{dateFormat.format(new Date(data.createdAt))}</Fact>
                <Fact label="Last updated">{dateFormat.format(new Date(data.updatedAt))}</Fact>
              </dl>
            </section>
            {me.permissions.includes("tasks.read") && <TasksPanel target={{ type: "contact", id: data.id }} targetName={name} />}
            {/* Archiving and restoring decide whether consent may be changed, so it is asked again. */}
            <Fragment key={data.archivedAt}>{consent}</Fragment>
          </>
        }
        main={<RecordTabs activity={me.permissions.includes("activities.read") ? <ActivityTimeline target={{ type: "contact", id: data.id }} /> : undefined} emails={me.modules.includes("conversations") && emails} files={me.modules.includes("files") && files} email={data.email} />}
      />

      <ContactActionDialogs
        workspaceId={workspaceId}
        contact={data}
        action={action}
        onClose={() => setAction(null)}
        returnFocusTo={more}
        onDone={(message: string, saved?: Contact) => {
          setAction(null);
          setToast(message);
          if (!saved) void contact.refetch();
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
          entity="CONTACT"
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
          entity="contact"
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

/** The contact page before the contact arrives. */
export function ContactSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-6">
      <RecordHeaderSkeleton
        avatar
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
            <FactsSkeleton title="Details" labels={["First name", "Last name", "Email", "Phone", "Job title", "Company"]} />
            <FactsSkeleton title="Record" labels={["Owner", "Created", "Last updated"]} stacked />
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
