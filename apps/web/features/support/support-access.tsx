"use client";
import { accessHoursText, accessScopeText, accessTimeLeft } from "@folio/contracts/support";
import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Person } from "../../components/shared/person";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useSuspended, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { AccessDialog } from "./access-dialogs";
import { Facts, Marks, Panel, Views, firstName, resultOf, scopeNames } from "./access-parts";
import type { AccessStep, SupportAccess } from "./api";
import { accessDescription, accessTitle } from "./labels";
import { useSupportAccess } from "./queries";
import { AccessSkeleton } from "./skeletons";

const never = ["See leads, contacts, companies or deals", "Read activities, conversations or files", "Change anything"];

/** Settings → Support access, for Owners: who at Folio asks to look inside, the decision, and what was opened. */
export function SupportAccessSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  // Of a suspended workspace only an Owner gets as far as this page, and the membership can't be read.
  const suspended = useSuspended(workspaceId);
  const allowed = suspended || Boolean(membership.data?.permissions.includes("support.access.decide"));
  const access = useSupportAccess(workspaceId, allowed);
  const settings = useWorkspaceSettings(workspaceId);
  const [asking, setAsking] = useState<{ step: AccessStep; access: SupportAccess }>();
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const content = useRef<HTMLElement>(null);
  const focusTarget = useRef<HTMLElement | null>(null);

  if (!allowed && membership.data) return <HiddenPage />;
  const zone = settings.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const failed = [...(allowed ? [] : [membership]), access].find((query) => failureScope(query) === "load");
  const open = access.data?.pages[0]?.open ?? [];
  const earlier = access.data?.pages.flatMap((page) => page.data) ?? [];
  const ask = (step: AccessStep) => (chosen: SupportAccess) => {
    focusTarget.current = null;
    setAsking({ step, access: chosen });
  };
  return (
    <div className="grid min-w-0 max-w-record gap-6 text-sm">
      <PageHeader level={2} title={accessTitle} description={accessDescription} />
      {failed ? (
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      ) : !access.data ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading support access" />
          <AccessSkeleton />
        </div>
      ) : (
        <>
          {failureScope(access) === "refresh" && <RefreshFailure requestId={failureReference(access.error)} onRetry={() => void access.refetch()} />}
          <section ref={content} tabIndex={-1} aria-label="Access now" className="grid min-w-0 gap-4 outline-none">
            {open.length === 0 && <Nobody />}
            {open.map((one) =>
              one.state === "ACTIVE" ? (
                <Active key={one.id} access={one} zone={zone} onEnd={ask("end")} onOver={() => void access.refetch()} />
              ) : (
                <Waiting key={one.id} access={one} zone={zone} workspaceId={workspaceId} onApprove={ask("approve")} onDeny={ask("deny")} />
              ),
            )}
          </section>
          {earlier.length > 0 && <Earlier rows={earlier} zone={zone} />}
          {access.hasNextPage && (
            <div>
              <Button size="sm" pending={access.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void access.fetchNextPage()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
      {asking && (
        <AccessDialog
          {...asking}
          returnFocusTo={focusTarget}
          onClose={() => {
            // After a refusal the panel with the button may be gone, and the focus would be lost with it.
            if (!open.some(({ id, state }) => id === asking.access.id && state === asking.access.state)) focusTarget.current = content.current;
            setAsking(undefined);
          }}
          onDone={(message) => {
            focusTarget.current = content.current;
            setAsking(undefined);
            setToast(message);
          }}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

const Nobody = () => (
  <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
    <ShieldCheck className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
    <h3 className="m-0 text-base font-semibold text-ink">Nobody at Folio has access</h3>
    <p className="m-0 max-w-md text-ink-muted">If support needs to look at your settings to help you, they ask here first. You decide, and access ends by itself.</p>
  </div>
);

interface OpenProps {
  access: SupportAccess;
  zone: string;
}
type Ask = (access: SupportAccess) => void;

function Waiting({ access, zone, workspaceId, onApprove, onDeny }: OpenProps & { workspaceId: string; onApprove: Ask; onDeny: Ask }) {
  const { operatorName, reason, ticket, scopes, hours, endsAt } = access;
  const name = firstName(access);
  const time = accessHoursText(hours);
  return (
    <Panel title="Folio asks for access" badge={<Badge tone="warning">Waiting for you</Badge>}>
      <Facts
        facts={[
          ["Who", `${operatorName}, Folio support`],
          [
            "Why",
            <>
              <span className="whitespace-pre-line">“{reason}”</span>
              {ticket && (
                <>
                  {" "}
                  Request <Link href={`/w/${workspaceId}/support/${ticket.id}`}>{ticket.number}</Link>
                </>
              )}
            </>,
          ],
          ["What", scopeNames(scopes)],
          ["How long", `${time}, from the moment you approve`],
        ]}
      />
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Marks title={`${name} could see`} items={scopes.map((scope) => accessScopeText[scope].about)} allowed />
        <Marks title={`${name} could never`} items={never} allowed={false} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={() => onApprove(access)}>
          Approve for {time}
        </Button>
        <Button size="sm" onClick={() => onDeny(access)}>
          Deny
        </Button>
        <span className="text-ink-muted">Without an answer the request ends on {formatInZone(endsAt, zone)}.</span>
      </div>
    </Panel>
  );
}

const TICK_MS = 15_000;
function Active({ access, zone, onEnd, onOver }: OpenProps & { onEnd: Ask; onOver: () => void }) {
  const { operatorName, scopes, decidedBy, decidedAt, endsAt, viewCount } = access;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const left = accessTimeLeft(endsAt, now);
  const over = left === null;
  // Once its time is over the server lists it among the earlier ones.
  const tell = useRef(onOver);
  tell.current = onOver;
  useEffect(() => {
    if (over) tell.current();
  }, [over]);
  return (
    <Panel title={`${operatorName} ${over ? "had" : "has"} access`} badge={over ? <Badge>Ended</Badge> : <Badge tone="info">{left} left</Badge>}>
      <Facts
        facts={[
          ["What", `${scopeNames(scopes)}, read only`],
          [
            "Approved by",
            <span key="by" className="inline-flex flex-wrap items-center gap-x-2">
              <Person name={decidedBy ?? "Unknown member"} />
              {decidedAt && <time dateTime={decidedAt}>{formatInZone(decidedAt, zone)}</time>}
            </span>,
          ],
          ["Ends", `${formatInZone(endsAt, zone)}, by itself`],
        ]}
      />
      <div>
        <p className="mt-0 mb-2 font-medium">Opened so far</p>
        {viewCount === 0 ? <p className="m-0 text-ink-muted">Nothing yet.</p> : <Views access={access} zone={zone} />}
      </div>
      {!over && (
        <div>
          <Button variant="danger" size="sm" onClick={() => onEnd(access)}>
            End access now
          </Button>
        </div>
      )}
    </Panel>
  );
}

const cell = "px-4 py-3 max-md:p-0";
const Earlier = ({ rows, zone }: { rows: readonly SupportAccess[]; zone: string }) => (
  <section aria-labelledby="earlier-access" className="grid min-w-0 gap-3">
    <h3 id="earlier-access" className="m-0 text-base font-semibold text-ink">
      Earlier requests
    </h3>
    <div className="min-w-0 overflow-hidden rounded-surface border border-border-subtle bg-surface">
      <table aria-labelledby="earlier-access" className="w-full border-collapse text-left max-md:block">
        <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
          <tr>
            {["What", "Who", "When", "Result", "Opened"].map((label) => (
              <th key={label} scope="col" className="px-4 py-2.5 font-medium">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border-subtle align-top first:border-t-0 max-md:grid max-md:gap-1.5 max-md:px-4 max-md:py-3">
              <td className={cell}>
                <span className="[overflow-wrap:anywhere]">{scopeNames(row.scopes)}</span>
                <span className="block text-xs text-ink-muted [overflow-wrap:anywhere]">{row.reason}</span>
              </td>
              <td className={`${cell} [overflow-wrap:anywhere] text-ink-muted`}>{row.operatorName}</td>
              <td className={`${cell} text-ink-muted tabular-nums`}>
                <time dateTime={row.createdAt}>{formatInZone(row.createdAt, zone)}</time>, {accessHoursText(row.hours)}
              </td>
              <td className={`${cell} [overflow-wrap:anywhere] text-ink-muted`}>{resultOf(row)}</td>
              <td className={`${cell} text-ink-muted`}>
                {row.viewCount === 0 ? (
                  "Nothing"
                ) : (
                  <details>
                    <summary className="cursor-pointer">{row.viewCount === 1 ? "1 view" : `${row.viewCount} views`}</summary>
                    <div className="mt-2">
                      <Views access={row} zone={zone} />
                    </div>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);

/** On a question to support, for an Owner: the request for access that belongs to it. It only leads to the page that decides. */
export function AccessBanner({ requestId }: { requestId: string }) {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const suspended = useSuspended(workspaceId);
  const { data } = useSupportAccess(workspaceId, suspended || Boolean(membership.data?.permissions.includes("support.access.decide")));
  const open = data?.pages[0]?.open.find(({ ticket }) => ticket?.id === requestId);
  if (!open) return null;
  const waiting = open.state === "PENDING_APPROVAL";
  return (
    <section aria-label="Support access" className="flex flex-wrap items-center gap-3 rounded-surface border border-info/30 bg-info-tint px-4 py-3 text-ink">
      <ShieldCheck className="size-4 shrink-0 text-info" aria-hidden="true" />
      <div className="min-w-0 flex-1 basis-60">
        <p className="m-0 font-medium">{waiting ? `${firstName(open)} asks for access: ${scopeNames(open.scopes)}` : `${firstName(open)} has access: ${scopeNames(open.scopes)}`}</p>
        <p className="m-0 text-ink-muted">{waiting ? `${accessHoursText(open.hours)}, read only. Nothing is shared until an Owner approves.` : "Read only. You can end it at any time."}</p>
      </div>
      <Button size="sm" asChild>
        <Link href={`/w/${workspaceId}/settings/support-access`}>{waiting ? "Review the request" : "See the access"}</Link>
      </Button>
    </section>
  );
}
