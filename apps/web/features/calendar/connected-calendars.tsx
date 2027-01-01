"use client";
import { CalendarSync, Link2, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { formatInZone } from "../engagement/public";
import { ReturnBanner, useStartConnect } from "../integrations/public";
import { failureMessage, failureReference, failureScope } from "../tenancy/public";
import { calendarApi, type CalendarConnection, type CalendarProvider } from "./api";
import { ConnectedCalendarsSkeleton } from "./calendar-skeleton";
import { rescueFocus } from "./focus";
import { linkState } from "./link-state";
import { useCalendarConnections, useDisconnectCalendar } from "./queries";

const card = "rounded-surface border border-border-subtle bg-surface";

/** The reader's own calendars at outside providers: link, reconnect and disconnect. Nobody else sees them. */
export function ConnectedCalendars({ workspaceId, zone, canWrite, justConnected, onReturned, onDone }: {
  workspaceId: string;
  zone: string | undefined;
  canWrite: boolean;
  /** The provider just sent the member back with a new link. */
  justConnected: boolean;
  onReturned: () => void;
  onDone: (message: string) => void;
}) {
  const query = useCalendarConnections(workspaceId);
  useEffect(() => {
    if (!justConnected) return;
    onDone("Calendar connected.");
    onReturned();
  }, [justConnected, onDone, onReturned]);

  const linked = query.data?.data ?? [];
  // The button that was pressed goes with its calendar, whichever of the list and the answer comes first.
  const [removed, setRemoved] = useState<string | null>(null);
  const gone = removed !== null && !linked.some(({ id }) => id === removed);
  useEffect(() => {
    if (gone) rescueFocus("calendar-tab-connected");
  }, [gone]);
  const providers = query.data?.providers ?? [];
  return (
    <div className="grid min-w-0 max-w-work gap-6">
      <ReturnBanner onDismiss={() => rescueFocus("calendar-tab-connected")} />
      {failureScope(query) === "load" ? (
        <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
      ) : !query.data || !zone ? (
        <div aria-busy="true">
          <LoadingStatus label="Loading connected calendars" />
          <ConnectedCalendarsSkeleton />
        </div>
      ) : (
        <>
          {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
          {linked.length === 0 ? (
            <div className={`${card} grid justify-items-center gap-2 px-6 py-10 text-center`}>
              <CalendarSync className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
              <h2 className="m-0 text-base font-semibold text-ink">No calendar connected</h2>
              <p className="m-0 max-w-md text-sm text-ink-muted">
                {providers.length === 0
                  ? "No calendar provider is set up on this server yet. Ask an owner or admin."
                  : canWrite
                    ? "Your Folio meetings appear in the calendar you connect, and Folio shows when you are busy there."
                    : "Your role in this workspace can't connect a calendar. Ask an owner or admin if you need one."}
              </p>
              {canWrite && providers.length > 0 && (
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <ConnectCalendar workspaceId={workspaceId} providers={providers} label="Connect a calendar" variant="primary" />
                </div>
              )}
            </div>
          ) : (
            <section aria-labelledby="linked-title" className="grid min-w-0 gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="linked-title" className="m-0 text-base font-semibold text-ink">
                  Your calendars
                </h2>
                {canWrite && providers.length > 0 && <ConnectCalendar workspaceId={workspaceId} providers={providers} label="Connect another calendar" />}
              </div>
              <ul className={`${card} m-0 grid min-w-0 list-none p-0`}>
                {linked.map((one) => (
                  <LinkedCalendar key={one.id} workspaceId={workspaceId} calendar={one} zone={zone} canWrite={canWrite} onDone={onDone} onRemoved={() => setRemoved(one.id)} />
                ))}
              </ul>
            </section>
          )}
          <section aria-labelledby="calendar-privacy" className={`${card} grid gap-2 px-4 py-4`}>
            <h2 id="calendar-privacy" className="m-0 flex items-center gap-2 text-base font-semibold text-ink">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              What is shared
            </h2>
            <ul className="m-0 grid list-disc gap-1 pl-5 text-sm text-ink-muted">
              <li>Folio adds your meetings to your calendar with their title, time, place and a link back. Notes and customers stay in Folio.</li>
              <li>From your calendar Folio keeps only when you are busy in the next 91 days, never what the events are about.</li>
              <li>Only you see those busy times in Folio.</li>
              <li>Change meetings in Folio. A change made in the other calendar is replaced the next time the meeting changes.</li>
            </ul>
          </section>
        </>
      )}
    </div>
  );
}

function LinkedCalendar({
  workspaceId,
  calendar,
  zone,
  canWrite,
  onDone,
  onRemoved,
}: {
  workspaceId: string;
  calendar: CalendarConnection;
  zone: string;
  canWrite: boolean;
  onDone: (message: string) => void;
  onRemoved: () => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [confirming, setConfirming] = useState(false);
  const reconnect = useStartConnect();
  const disconnect = useDisconnectCalendar(workspaceId);
  const state = linkState(calendar);
  return (
    <li className="grid gap-3 border-t border-border-subtle px-4 py-3 first:border-t-0">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3">
        <CalendarSync className="box-content size-4 shrink-0 rounded-control bg-surface-muted p-2 text-ink-muted" aria-hidden="true" />
        <div className="grid min-w-0 flex-1 basis-48">
          <span className="text-sm font-medium text-ink [overflow-wrap:anywhere]">{calendar.address}</span>
          <span className="text-xs text-ink-muted">
            {calendar.providerName}
            {calendar.lastSyncedAt && `, last sync ${formatInZone(calendar.lastSyncedAt, zone)}`}
          </span>
        </div>
        <Badge tone={state.tone}>{state.label}</Badge>
        <div className="flex flex-wrap gap-2">
          {canWrite && calendar.health === "NEEDS_REAUTH" && (
            <Button
              size="sm"
              variant="primary"
              aria-label={`Reconnect ${calendar.address}`}
              pending={reconnect.isPending}
              pendingLabel="Opening…"
              onClick={() => reconnect.mutate(() => calendarApi.reauthorizeCalendar(workspaceId, calendar))}
            >
              Reconnect
            </Button>
          )}
          <Button ref={trigger} size="sm" aria-label={`Disconnect ${calendar.address}`} disabled={reconnect.isPending} onClick={() => setConfirming(true)}>
            Disconnect
          </Button>
        </div>
      </div>
      {state.detail && <p className="m-0 text-sm text-ink-muted">{state.detail}</p>}
      {reconnect.error && <ErrorState message={failureMessage(reconnect.error)} requestId={failureReference(reconnect.error)} />}
      <ConfirmDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          if (!open) disconnect.reset();
        }}
        title={`Disconnect ${calendar.address}?`}
        description="Folio stops syncing at once and deletes the busy times it read. Meetings already in that calendar stay there and are no longer updated. You can connect it again at any time."
        confirmLabel="Disconnect"
        pendingLabel="Disconnecting…"
        pending={disconnect.isPending}
        error={disconnect.error ? { message: failureMessage(disconnect.error), requestId: failureReference(disconnect.error) } : null}
        returnFocusTo={trigger}
        // The calendar leaves the list, and this row with it, before a callback given to `mutate` would run.
        onConfirm={() =>
          void disconnect.mutateAsync(calendar).then(
            () => {
              onDone(`${calendar.address} was disconnected.`);
              onRemoved();
            },
            () => undefined,
          )
        }
      />
    </li>
  );
}

/** With one provider the button opens its consent page at once; with several, a dialog asks which first. */
function ConnectCalendar({ workspaceId, providers, label, variant = "secondary" }: { workspaceId: string; providers: readonly CalendarProvider[]; label: string; variant?: "secondary" | "primary" }) {
  const connect = useStartConnect();
  const [choosing, setChoosing] = useState(false);
  const [provider, setProvider] = useState(providers[0]?.code ?? "");
  const only = providers.length === 1 ? providers[0] : undefined;
  const start = (code: string) => connect.mutate(() => calendarApi.connectCalendar(workspaceId, code));
  const failure = connect.error ? <ErrorState message={failureMessage(connect.error)} requestId={failureReference(connect.error)} /> : null;
  return (
    <>
      <Button
        variant={variant}
        pending={connect.isPending && !choosing}
        pendingLabel="Opening…"
        aria-label={only ? `${label} with ${only.name}` : undefined}
        onClick={() => (only ? start(only.code) : setChoosing(true))}
      >
        <Link2 aria-hidden="true" />
        {label}
      </Button>
      {!choosing && failure && <div className="basis-full text-left">{failure}</div>}
      <Dialog
        open={choosing}
        onOpenChange={(open) => {
          if (connect.isPending) return;
          setChoosing(open);
          if (!open) connect.reset();
        }}
      >
        <DialogContent title={label} description="You'll sign in at the provider and approve access. Folio never sees your password.">
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              if (provider) start(provider);
            }}
          >
            <RadioGroupField
              name="calendar-provider"
              legend="Provider"
              required
              value={provider}
              onChange={setProvider}
              disabled={connect.isPending}
              options={providers.map((entry) => ({ value: entry.code, label: entry.name }))}
            />
            {failure}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={connect.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={connect.isPending} pendingLabel="Opening…">
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
