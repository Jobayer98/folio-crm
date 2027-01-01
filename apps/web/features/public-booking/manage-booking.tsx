"use client";
import { CircleCheck } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { bookingLimits } from "@folio/contracts/booking";
import { BookingFailure, bookingApi, bookingFailureText, type Booking } from "./api";
import { Fact } from "./public-booking";
import { SlotPicker, SlotPickerSkeleton, useOwnZone } from "./slot-picker";
import { periodOf } from "./times";

/** What a visitor's private link opens: the meeting they booked, to move or to cancel until it begins. */
export function ManageBooking({ token, booking }: { token: string; booking: Booking }) {
  const [current, setCurrent] = useState(booking);
  const [state, setState] = useState<"shown" | "moving" | "moved" | "canceled">("shown");
  const [zone, setZone] = useOwnZone();
  const [picked, setPicked] = useState<string | null>(null);
  const [lastPick, setLastPick] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [round, setRound] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const first = useRef(true);

  // The focus follows the step, so that a keyboard or a screen reader goes on there.
  useEffect(() => {
    if (first.current) first.current = false;
    else if (state) heading.current?.focus();
  }, [state]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round makes a new function, which asks again.
  const load = useCallback((from: string, signal: AbortSignal) => bookingApi.slots(token, from, signal), [token, round]);

  const move = async () => {
    if (!picked || !zone || pending) return;
    setPending(true);
    setFailure(null);
    try {
      setCurrent(await bookingApi.reschedule(token, { startsAt: picked, timeZone: zone }));
      setPicked(null);
      setLastPick(null);
      setState("moved");
    } catch (error) {
      setFailure(bookingFailureText(error));
      if (error instanceof BookingFailure && error.code === "SLOT_TAKEN") {
        setPicked(null);
        heading.current?.focus();
        setRound((count) => count + 1);
      }
    } finally {
      setPending(false);
    }
  };
  const cancel = async () => {
    setPending(true);
    setFailure(null);
    try {
      await bookingApi.cancel(token);
      setCanceling(false);
      setState("canceled");
    } catch (error) {
      setFailure(bookingFailureText(error));
    } finally {
      setPending(false);
    }
  };

  const shownZone = zone ?? current.timeZone;
  const length = Date.parse(current.endsAt) - Date.parse(current.startsAt);
  const header = (title: string) => (
    <header className="grid gap-1 [overflow-wrap:anywhere]">
      <p className="m-0 text-sm text-ink-muted">{current.workspaceName}</p>
      <h1 ref={heading} tabIndex={-1} className="m-0 text-2xl font-semibold tracking-tight text-ink outline-none">
        {title}
      </h1>
    </header>
  );
  const facts = (
    <dl className="m-0 grid gap-3 text-sm">
      <Fact term="What" value={`${current.title} with ${current.hostName}`} />
      <Fact term="When" value={periodOf(current.startsAt, current.endsAt, shownZone)} />
      {current.location && <Fact term="Where" value={current.location} />}
    </dl>
  );

  if (state === "canceled") {
    return (
      <div className="grid justify-items-start gap-4">
        <CircleCheck className="size-8 text-success" aria-hidden="true" />
        {header("Your meeting is canceled")}
        <p className="m-0 text-ink-muted [overflow-wrap:anywhere]">
          {current.title}, {periodOf(current.startsAt, current.endsAt, shownZone)}. {current.workspaceName} sees it too.
        </p>
      </div>
    );
  }
  if (state === "moving") {
    return (
      <div className="grid gap-6">
        {header(picked ? "Move your meeting?" : "Choose a new time")}
        {failure && <ErrorState message={failure} />}
        {picked ? (
          <>
            <dl className="m-0 grid gap-3 text-sm">
              <Fact term="Now" value={periodOf(current.startsAt, current.endsAt, shownZone)} />
              <Fact term="New time" value={periodOf(picked, new Date(Date.parse(picked) + length).toISOString(), shownZone)} />
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" pending={pending} pendingLabel="Moving…" onClick={() => void move()}>
                Move the meeting
              </Button>
              <Button
                disabled={pending}
                onClick={() => {
                  setPicked(null);
                  heading.current?.focus();
                }}
              >
                Choose another time
              </Button>
            </div>
          </>
        ) : (
          <>
            {zone ? (
              <SlotPicker
                load={load}
                horizonDays={bookingLimits.horizonDays}
                zone={zone}
                onZoneChange={setZone}
                near={lastPick ?? current.startsAt}
                onPick={(start) => {
                  setFailure(null);
                  setPicked(start);
                  setLastPick(start);
                  heading.current?.focus();
                }}
              />
            ) : (
              <SlotPickerSkeleton />
            )}
            <div>
              <Button
                onClick={() => {
                  setFailure(null);
                  setState("shown");
                }}
              >
                Keep the current time
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }
  return (
    <div className="grid gap-6">
      {header(state === "moved" ? "Your meeting was moved" : "Your meeting")}
      {facts}
      {state === "moved" && <p className="m-0 text-sm text-ink-muted">We are emailing you the new details and a calendar file.</p>}
      {!current.canCancel && <p className="m-0 text-sm text-ink-muted">This meeting can't be changed here right now. Contact {current.workspaceName}.</p>}
      {current.canCancel && (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            {current.canReschedule && <Button onClick={() => setState("moving")}>Change the time</Button>}
            <Button ref={cancelButton} onClick={() => setCanceling(true)}>
              Cancel the meeting
            </Button>
          </div>
          {!current.canReschedule && <p className="m-0 text-sm text-ink-muted">To move it to another time, contact {current.workspaceName}.</p>}
        </div>
      )}
      <ConfirmDialog
        open={canceling}
        onOpenChange={(open) => {
          setCanceling(open);
          if (!open) setFailure(null);
        }}
        title="Cancel this meeting?"
        description={`${current.title}, ${periodOf(current.startsAt, current.endsAt, shownZone)}. This link stops working once it is canceled.`}
        confirmLabel="Cancel the meeting"
        cancelLabel="Keep it"
        pendingLabel="Canceling…"
        pending={pending}
        error={canceling && failure ? { message: failure } : null}
        returnFocusTo={cancelButton}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}
