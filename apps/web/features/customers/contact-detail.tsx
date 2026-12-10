"use client";
import { contactName, formatPhone } from "@folio/contracts/customers";
import { Archive, ChevronLeft, Ellipsis } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { Skeleton } from "../../components/ui/skeleton";
import { ApiFailure, failureReference, failureScope, failureMessage, useMembership, useWorkspaceId } from "../tenancy/public";
import { ActivityTimeline } from "../engagement/public";
import type { Contact } from "./api";
import { ContactActionDialogs, contactActions, type ContactAction } from "./contact-actions";
import { ContactCompany } from "./contact-company";
import { useContact } from "./queries";

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * Contact detail. The company shows per BR-CUS-020; values render as text and long values wrap.
 */
export function ContactDetail() {
  const workspaceId = useWorkspaceId();
  const { contactId } = useParams<{ contactId: string }>();
  const contact = useContact(workspaceId, contactId);
  const membership = useMembership(workspaceId);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [action, setAction] = useState<ContactAction | null>(null);
  const more = useRef<HTMLButtonElement | null>(null);

  // A contact created elsewhere arrives with ?created=1: confirm it once, then drop the flag from the URL.
  useEffect(() => {
    if (params.get("created") !== "1") return;
    setToast("Contact created.");
    router.replace(pathname);
  }, [params, pathname, router]);

  const back = (
    <Link href={`/w/${workspaceId}/contacts`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Contacts
    </Link>
  );

  const failure = failureScope(contact);
  if (failure === "load") {
    const missing = contact.error instanceof ApiFailure && contact.error.status === 404;
    return (
      <div className="grid max-w-6xl gap-6">
        {back}
        {missing ? (
          <div className="grid justify-items-center gap-2 rounded-control border border-dashed border-border-subtle px-6 py-10 text-center">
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
  if (!contact.data || !membership.data) {
    return (
      <div className="grid max-w-6xl grid-cols-1 gap-6" aria-busy="true">
        <LoadingStatus label="Loading contact" />
        {back}
        <Skeleton className="h-7 w-72 max-w-full" />
        <Skeleton className="h-48" />
      </div>
    );
  }

  const data = contact.data;
  const me = membership.data;
  const name = contactName(data);
  const actions = contactActions(me.permissions, data);
  const menuActions = actions.filter((a) => a === "reassign" || a === "archive");
  const owner = data.ownerName
    ? `${data.ownerName}${data.ownerMembershipId === me.membershipId ? " (you)" : ""}`
    : "Unassigned";

  return (
    <div className="grid max-w-6xl min-w-0 gap-6">
      {back}
      {failure === "refresh" && <RefreshFailure requestId={failureReference(contact.error)} onRetry={() => void contact.refetch()} />}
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

      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-5">
        <div className="grid min-w-0 flex-[1_1_20rem] gap-2">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-ink [overflow-wrap:anywhere]">{name}</h1>
          <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            {data.jobTitle && <span className="[overflow-wrap:anywhere]">{data.jobTitle}</span>}
            {(data.companyId || data.companyRestricted) && (
              <span className="[overflow-wrap:anywhere]">
                <ContactCompany workspaceId={workspaceId} contact={data} />
              </span>
            )}
            <Badge className="max-w-full truncate">Owner: {owner}</Badge>
            {data.archivedAt && <Badge tone="warning">Archived</Badge>}
          </div>
        </div>
        <div className="flex shrink-0 gap-2">
          {actions.includes("edit") && <Button onClick={() => setAction("edit")}>Edit</Button>}
          {menuActions.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button ref={more} size="icon" aria-label={`More actions for ${name}`}>
                  <Ellipsis aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {menuActions.includes("reassign") && (
                  <DropdownMenuItem onSelect={() => setAction("reassign")}>Reassign…</DropdownMenuItem>
                )}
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

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section aria-labelledby="contact-details" className="rounded-control border border-border-subtle p-5">
          <h2 id="contact-details" className="m-0 mb-4 text-base font-semibold">
            Details
          </h2>
          <dl className="m-0 grid gap-x-6 gap-y-4 md:grid-cols-2">
            <Item label="First name">{data.firstName}</Item>
            <Item label="Last name">{data.lastName}</Item>
            <Item label="Email">{data.email && <a href={`mailto:${data.email}`}>{data.email}</a>}</Item>
            <Item label="Phone">{data.phone && <a href={`tel:${data.phone}`}>{formatPhone(data.phone)}</a>}</Item>
            <Item label="Job title">{data.jobTitle}</Item>
            <Item label="Company">
              {(data.companyId || data.companyRestricted) && <ContactCompany workspaceId={workspaceId} contact={data} />}
            </Item>
          </dl>
        </section>
        <section aria-labelledby="contact-record" className="rounded-control border border-border-subtle p-5">
          <h2 id="contact-record" className="m-0 mb-4 text-base font-semibold">
            Record
          </h2>
          <dl className="m-0 grid gap-4">
            <Item label="Owner">{owner}</Item>
            <Item label="Created">{dateFormat.format(new Date(data.createdAt))}</Item>
            <Item label="Last updated">{dateFormat.format(new Date(data.updatedAt))}</Item>
          </dl>
        </section>
      </div>

      {me.permissions.includes("activities.read") && <ActivityTimeline target={{ type: "contact", id: data.id }} />}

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
      />
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-ink-muted">{label}</dt>
      <dd className="m-0 mt-0.5 text-sm [overflow-wrap:anywhere]">{children || <span className="text-ink-subtle">—</span>}</dd>
    </div>
  );
}
