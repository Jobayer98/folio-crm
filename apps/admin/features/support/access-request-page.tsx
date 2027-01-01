"use client";
import { accessAnswerDays, accessHoursText, accessNever, accessScopeText, accessTimeLeft } from "@folio/contracts/support";
import { Building2, CircleCheck, CircleSlash, Clock, Eye, Lock, ShieldCheck, Undo2, User } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AccessStateBadge } from "../../components/access-status";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { Button, Callout, FailureCallout, Icon, KeyValues, Loading, NotFoundState, ErrorState, PageHeader, Panel, RefreshFailure, Skeleton, State, Timeline } from "../../components/ui";
import { isMissing } from "../../lib/api";
import { dateTime, number, relative } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { type AccessDetail, type AccessView, type Scope, useAccessChange, useAccessRequest } from "./access-data";
import { ScopeContent } from "./access-scope";

/** One request to look inside a business: the decision, the time that is left, and what was opened. */
export function AccessRequestPage() {
  const { accessRequestId } = useParams<{ accessRequestId: string }>();
  const { can } = useSession();
  const query = useAccessRequest(accessRequestId, can("support.view"));
  const request = query.data;
  return (
    <Page title={request ? request.number : "Access request"} permission="support.view" parent={{ label: "Access requests", href: "/support/access" }}>
      {request ? (
        <>
          {query.isError && <RefreshFailure what="This request" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Details key={request.id} request={request} onOver={() => void query.refetch()} />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? (
            <NotFoundState what="Access request" back="/support/access" backLabel="Back to access requests" />
          ) : (
            <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
          )}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

interface Props {
  request: AccessDetail;
}

const TICK_MS = 5_000;
/** The time now while access is open, so that what is left counts down and what was read goes away at the end, not at the next refresh. */
function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

function Details({ request: stored, onOver }: Props & { onOver: () => void }) {
  const { can } = useSession();
  const now = useNow(stored.state === "ACTIVE");
  const over = stored.state === "ACTIVE" && now >= Date.parse(stored.endsAt);
  const request: AccessDetail = over ? { ...stored, state: "EXPIRED" } : stored;
  const { business, state, requestedBy, createdAt, reason, scopes, hours, ticket } = request;
  const tell = useRef(onOver);
  tell.current = onOver;
  useEffect(() => {
    if (over) tell.current();
  }, [over]);
  return (
    <>
      <PageHeader
        title={`${request.number}: ${business.name}`}
        badges={<AccessStateBadge state={state} />}
        meta={
          <>
            <span>
              <Icon of={Building2} />
              {can("businesses.view") ? <Link href={`/businesses/${business.id}`}>{business.name}</Link> : business.name}
            </span>
            <span>
              <Icon of={User} />
              {requestedBy}
            </span>
            <span title={dateTime(createdAt)}>
              <Icon of={Clock} />
              Asked {relative(createdAt)}
            </span>
          </>
        }
        actions={can("support.access") && <Close request={request} />}
      />
      <Standing request={request} now={now} />
      <div className="grid cols-side">
        <div className="stack">
          <Scopes request={request} />
        </div>
        <div className="stack">
          <Panel title="Request">
            <KeyValues
              pairs={[
                ["Reason", <span key="reason" className="wrap-anywhere" style={{ whiteSpace: "pre-line" }}>{reason}</span>],
                ["Duration", accessHoursText(hours)],
                ["Ticket", ticket && <Link key="ticket" href={`/support/${ticket.id}`}>{ticket.number}</Link>],
                ["Parts", scopes.map((scope) => accessScopeText[scope].name).join(", ")],
              ]}
            />
          </Panel>
          <Decision request={request} />
          <Opened request={request} />
        </div>
      </div>
    </>
  );
}

/** What the request waits for or how long it still lasts, in one line. */
function Standing({ request: { state, endsAt, denialNote, business, mine, requestedBy }, now }: Props & { now: number }) {
  if (state === "PENDING_APPROVAL")
    return (
      <Callout tone="info" icon={Clock}>
        <strong>Waiting for an Owner of {business.name}.</strong> Without an answer it ends on {dateTime(endsAt)}, {accessAnswerDays} days after it was asked.
      </Callout>
    );
  if (state === "ACTIVE")
    return (
      <Callout tone="success" icon={ShieldCheck}>
        <strong>{accessTimeLeft(endsAt, now)} left.</strong> Ends on {dateTime(endsAt)}. {mine ? "Every part you open is listed for the Owner." : `Only ${requestedBy} can open the approved parts.`}
      </Callout>
    );
  if (state === "DENIED")
    return (
      <Callout tone="danger">
        <strong>An Owner denied this.</strong> {denialNote ? `“${denialNote}”` : "They left no note."}
      </Callout>
    );
  return null;
}

function Decision({ request: { state, decidedBy, decidedAt, endedBy, endedAt, endsAt, createdAt, requestedBy } }: Props) {
  const approved = decidedAt !== null && state !== "DENIED";
  const items = [
    ...(endedAt ? [{ key: "ended", icon: CircleSlash, title: decidedAt ? "Ended early" : "Withdrawn", meta: `${endedBy ?? "Someone"}, ${dateTime(endedAt)}` }] : []),
    ...(state === "EXPIRED" ? [{ key: "over", icon: Clock, title: decidedAt ? "Time over" : "No answer in time", meta: dateTime(endsAt) }] : []),
    ...(decidedAt ? [{ key: "decided", icon: approved ? CircleCheck : CircleSlash, tone: approved ? ("success" as const) : ("danger" as const), title: approved ? "Approved" : "Denied", meta: `${decidedBy ?? "A former Owner"}, ${dateTime(decidedAt)}` }] : []),
    { key: "asked", icon: User, title: "Asked", meta: `${requestedBy}, ${dateTime(createdAt)}` },
  ];
  return (
    <Panel title="Decision">
      <Timeline items={items} />
    </Panel>
  );
}

const Opened = ({ request: { views, viewCount } }: Props) => (
  <Panel title="Opened so far" {...(viewCount > views.length && { footer: <span className="small muted">The latest {number(views.length)} of {number(viewCount)}</span> })}>
    {views.length === 0 ? <p className="small muted">Nothing was opened.</p> : <Timeline items={views.map(({ scope, viewedAt }) => ({ key: `${scope} ${viewedAt}`, icon: Eye, title: accessScopeText[scope].name, meta: dateTime(viewedAt) }))} />}
  </Panel>
);

/** The approved parts. Each opens on its own, because each opening is recorded. */
function Scopes({ request }: Props) {
  const { can } = useSession();
  const { view } = useAccessChange();
  const [opening, setOpening] = useState<Scope>();
  const [shown, setShown] = useState<AccessView>();
  const [failed, setFailed] = useState<unknown>();
  const busy = useRef(false);
  const { id, state, mine, scopes, requestedBy } = request;
  const active = state === "ACTIVE";
  const openable = active && mine && can("support.access");
  const open = async (scope: Scope) => {
    if (busy.current) return;
    busy.current = true;
    setOpening(scope);
    setFailed(undefined);
    setShown(undefined);
    try {
      setShown(await view(id, scope));
    } catch (error) {
      setFailed(error);
    } finally {
      busy.current = false;
      setOpening(undefined);
    }
  };
  const why = state === "PENDING_APPROVAL" ? "Opens once an Owner approves." : !active ? "Closed." : !mine ? `Only for ${requestedBy}, who asked.` : "Your role can’t open it.";
  return (
    <>
      <Panel title={active ? "Approved parts" : "Requested parts"} description={`Only to read. Never ${accessNever}.`} flush>
        <ul className="list">
          {scopes.map((scope) => (
            <li key={scope} className="row-link">
              <span className="grow">
                <span className="medium">{accessScopeText[scope].name}</span>
                <span className="xsmall muted block">{accessScopeText[scope].about}</span>
              </span>
              {openable ? (
                <Button small icon={Eye} pending={opening === scope} pendingLabel="Opening…" disabled={opening !== undefined && opening !== scope} aria-label={`Open ${accessScopeText[scope].name}`} onClick={() => open(scope)}>
                  {shown?.scope === scope ? "Read again" : "Open"}
                </Button>
              ) : (
                <span className="small muted">
                  <Icon of={Lock} /> {why}
                </span>
              )}
            </li>
          ))}
        </ul>
      </Panel>
      {failed !== undefined && <FailureCallout error={failed} />}
      {opening && (
        <Panel title={accessScopeText[opening].name}>
          <Loading label={`Opening ${accessScopeText[opening].name}`}>
            {[64, 80, 72, 76].map((width) => (
              <Skeleton key={width} width={`${width}%`} height={18} />
            ))}
          </Loading>
        </Panel>
      )}
      {/* What was read goes from the screen with the access itself. */}
      {openable && shown && (
        <Panel title={accessScopeText[shown.scope].name} description={`As it was on ${dateTime(shown.viewedAt)}`}>
          <ScopeContent view={shown} />
        </Panel>
      )}
      {openable && !shown && !opening && failed === undefined && (
        <div className="panel">
          <State icon={Eye} title="Nothing is open">
            Open a part to read it. The Owner sees which one and when.
          </State>
        </div>
      )}
    </>
  );
}

function Close({ request: { id, number: name, state, business } }: Props) {
  const { withdraw, end } = useAccessChange();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  if (state !== "PENDING_APPROVAL" && state !== "ACTIVE") return null;
  const waiting = state === "PENDING_APPROVAL";
  return (
    <>
      <Button icon={waiting ? Undo2 : CircleSlash} variant={waiting ? undefined : "danger-soft"} onClick={() => setAsking(true)}>
        {waiting ? "Withdraw request" : "End access"}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={waiting ? `Withdraw ${name}?` : `End access to ${business.name}?`}
        confirmLabel={waiting ? "Withdraw request" : "End access"}
        danger={!waiting}
        impact={waiting ? ["The Owners can no longer approve it.", "To look inside later, ask again."] : ["The approved parts close at once.", "To look inside again, an Owner has to approve a new request."]}
        onConfirm={async () => {
          await (waiting ? withdraw(id) : end(id));
          toast(waiting ? `${name} withdrawn` : "Access ended", { detail: business.name });
        }}
      />
    </>
  );
}
