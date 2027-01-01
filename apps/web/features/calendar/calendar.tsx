"use client";
import { meetingTargetTypes, type MeetingTargetType } from "@folio/contracts/calendar";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { HiddenPage } from "../../components/shared/hidden-page";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { Tabs } from "../../components/shared/tabs";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { setUrl } from "../../lib/url";
import { formatDueFull, fromZonedInput, toZonedInput, useNow, zoneAbbreviation } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembers, useMembership, useTeams, useSession, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { calendarApi, type Meeting } from "./api";
import { BookingPages } from "./booking-pages";
import { CalendarGrid, type CalendarData } from "./calendar-grid";
import { CalendarSkeleton, CalendarToolbarSkeleton } from "./calendar-skeleton";
import { ConnectedCalendars } from "./connected-calendars";
import { rescueFocus } from "./focus";
import { calendarPage, meetingFailure, targetPath } from "./labels";
import { MeetingDetails, OutcomeButtons } from "./meeting-details";
import { MeetingDialog, type Colleague } from "./meeting-dialog";
import { useMeeting, useMeetingCommand, useMeetings } from "./queries";
import { addDays, daysOf, rangeTitle, readDay, readView, readWhose, step, type CalendarView } from "./range";
import { WorkingHours } from "./working-hours";

const card = "rounded-surface border border-border-subtle bg-surface";
/** How far back meetings without an outcome are looked for: the API answers at most 45 days at once. */
const OUTCOME_DAYS = 43;
/** How many of them are listed at a time; the rest follow as these are done. */
const OUTCOMES_LISTED = 5;

/** Meetings by day, week and month, of the reader, a colleague or a team; the reader's own working hours; the calendars they linked; and their booking pages. */
export function Calendar() {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const pathname = usePathname();
  const params = useSearchParams();
  const now = useNow();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const me = membership.data;
  const can = (permission: string) => Boolean(me?.permissions.includes(permission));
  const allowed = can("meetings.read") && Boolean(me?.modules.includes("calendar"));
  const canWrite = can("meetings.write");

  const zone = settings.data?.timezone;
  const nowWall = zone ? toZonedInput(now, zone) : null;
  const today = nowWall?.slice(0, 10) ?? null;
  const asks = params.get("tab");
  const canPublish = can("booking-pages.manage");
  const tab = asks === "hours" || asks === "connected" || (asks === "booking" && canPublish) ? asks : "calendar";
  const tabs = calendarPage.tabs.filter((one) => one.id !== "booking" || canPublish);
  const view = readView(params.get("view"));
  const day = today && readDay(params.get("date"), today);
  // The shared demo account has no meetings, so its visitors start with a colleague's calendar.
  const other = identity.demo ? members.data?.pages[0]?.data.find((one) => one.status === "ACTIVE" && one.membershipId !== me?.membershipId) : undefined;
  const home = other ? `member:${other.membershipId}` : "";
  const who = params.get("who") ?? home;
  const undecided = identity.demo && !params.has("who") && (!me || members.isPending);
  const openId = /^[0-9a-f-]{36}$/.test(params.get("meeting") ?? "") ? params.get("meeting") : null;

  const range = useMemo(() => {
    if (!zone || !day || undecided) return null;
    const days = daysOf(view, day);
    const from = fromZonedInput(`${days[0]}T00:00`, zone);
    const to = fromZonedInput(`${addDays(days.at(-1) ?? day, 1)}T00:00`, zone);
    return from && to ? { from, to, whose: readWhose(who) } : null;
  }, [zone, day, view, who, undecided]);
  const list = useMeetings(workspaceId, range, allowed && tab === "calendar");

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [canceling, setCanceling] = useState<Meeting | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);

  // A meeting goes from its details to editing or canceling and back; the focus then returns to where all that began.
  const began = useRef<HTMLElement | null>(null);
  const inDialog = creating || Boolean(editing || canceling || openId);
  const wasInDialog = useRef(inDialog);
  useEffect(() => {
    if (wasInDialog.current && !inDialog) rescueFocus(began.current, "calendar-tab-calendar");
    wasInDialog.current = inDialog;
  }, [inDialog]);

  // Takes only the provider's answer out of the address, so the tab stays.
  const returned = useCallback(() => {
    const next = new URLSearchParams(window.location.search);
    next.delete("connected");
    setUrl(`${pathname}?${next}`, "replace");
  }, [pathname]);

  if (me && !allowed) return <HiddenPage />;

  /** Changes the address and keeps the rest of it. The defaults are left out. */
  const go = (changes: Record<string, string | null>, mode: "push" | "replace" = "push") => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    const text = next.toString();
    setUrl(text ? `${pathname}?${text}` : pathname, mode);
  };
  const openMeeting = (id: string) => {
    began.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    go({ meeting: id });
  };
  const goDay = (next: string, nextView: CalendarView = view) => go({ date: next === today ? null : next, view: nextView === "week" ? null : nextView });

  const active = (members.data?.pages ?? []).flatMap((page) => page.data).filter((one) => one.status === "ACTIVE");
  const colleagues: Colleague[] = active.map((one) => ({ id: one.membershipId, name: one.name })).sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  // The list has only the first members, and none for a role that may not read it; the reader is known either way.
  const myself = me && (colleagues.find((one) => one.id === me.membershipId) ?? { id: me.membershipId, name: identity.name });
  if (myself && !colleagues.includes(myself)) colleagues.push(myself);
  const whose = [
    ...(can("teams.read") ? (teams.data ?? []).map((team) => ({ value: `team:${team.teamId}`, label: `${team.name} (team)` })) : []),
    ...(can("members.read") ? colleagues.filter((one) => one.id !== me?.membershipId).map((one) => ({ value: `member:${one.id}`, label: one.name })) : []),
  ];
  // An address can name someone who left, or be read before the lists are there; the choice shown stays true to it.
  const asked = readWhose(who);
  if (asked.kind !== "me" && !whose.some((option) => option.value === who)) whose.push({ value: who, label: asked.kind === "team" ? "Another team" : "Another member" });
  const targetTypes = meetingTargetTypes.filter((type: MeetingTargetType) => can(`${targetPath[type]}.read`));

  const blocking = [membership, settings, ...(tab === "calendar" ? [list] : [])].find((query) => failureScope(query) === "load");
  const refresh = [settings, list].find((query) => failureScope(query) === "refresh");
  const data: CalendarData | null =
    list.data && zone
      ? { meetings: list.data.data, busy: list.data.busy, toWall: (iso) => toZonedInput(new Date(iso), zone), nameOf: (id) => (id === me?.membershipId ? (asked.kind === "me" ? undefined : "you") : colleagues.find((one) => one.id === id)?.name) }
      : null;
  const empty = data && data.meetings.length === 0 && data.busy.length === 0;
  const newMeeting = (
    <Button variant="primary" disabled={!myself} onClick={(event) => {
        began.current = event.currentTarget;
        setCreating(true);
      }}>
      <Plus aria-hidden="true" />
      New meeting
    </Button>
  );

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title={calendarPage.title} description={calendarPage.description} actions={canWrite && zone && newMeeting} />
      <Tabs idPrefix="calendar" label="Calendar sections" tabs={tabs} value={tab} onChange={(next) => go({ tab: next === "calendar" ? null : next, connected: null, error: null })} />

      {tab === "hours" ? (
        <div role="tabpanel" id="calendar-panel-hours" aria-labelledby="calendar-tab-hours">
          {blocking ? (
            <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
          ) : (
            <WorkingHours workspaceId={workspaceId} canWrite={canWrite} onSaved={setToast} />
          )}
        </div>
      ) : tab === "connected" ? (
        <div role="tabpanel" id="calendar-panel-connected" aria-labelledby="calendar-tab-connected">
          {blocking ? (
            <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
          ) : (
            <ConnectedCalendars workspaceId={workspaceId} zone={me && zone} canWrite={canWrite} justConnected={params.has("connected")} onReturned={returned} onDone={setToast} />
          )}
        </div>
      ) : tab === "booking" ? (
        <div role="tabpanel" id="calendar-panel-booking" aria-labelledby="calendar-tab-booking">
          <BookingPages workspaceId={workspaceId} onSaved={setToast} onOpenHours={() => {
              go({ tab: "hours" });
              document.getElementById("calendar-tab-hours")?.focus();
            }} />
        </div>
      ) : (
        <div role="tabpanel" id="calendar-panel-calendar" aria-labelledby="calendar-tab-calendar" className="grid min-w-0 gap-6">
          {day && zone ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => goDay(today ?? day)}>Today</Button>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="ghost" aria-label={`Previous ${view}`} onClick={() => goDay(step(view, day, -1))}>
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Button size="icon" variant="ghost" aria-label={`Next ${view}`} onClick={() => goDay(step(view, day, 1))}>
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
              <span aria-live="polite" className="grid">
                <span className="text-sm font-medium text-ink">{rangeTitle(view, day)}</span>
                <span className="text-xs text-ink-muted">Times in {zoneAbbreviation(zone)}, the workspace time zone</span>
              </span>
              <fieldset className="segmented md:ml-auto">
                <legend className="sr-only">View</legend>
                {calendarPage.views.map(({ value, label }) => (
                  <button key={value} type="button" className="segmented-item" aria-pressed={view === value} onClick={() => goDay(day, value)}>
                    {label}
                  </button>
                ))}
              </fieldset>
              {whose.length > 0 && (
                <SelectField
                  id="calendar-who"
                  label="Whose calendar"
                  hideLabel
                  className="w-52 max-w-full"
                  emptyLabel="My calendar"
                  value={asked.kind === "me" ? "" : who}
                  options={whose}
                  onValueChange={(next) => go({ who: next === home ? null : next || "me" })}
                />
              )}
            </div>
          ) : (
            !blocking && (
              <div aria-hidden="true">
                <CalendarToolbarSkeleton />
              </div>
            )
          )}

          {!blocking && refresh && <RefreshFailure requestId={failureReference(refresh.error)} onRetry={() => void refresh.refetch()} />}
          <div className="grid min-w-0 items-start gap-6 xl:has-[>section]:grid-cols-[minmax(0,1fr)_18rem]">
            <div className="grid min-w-0 gap-4">
              {blocking ? (
                <ErrorState message={failureMessage(blocking.error)} requestId={failureReference(blocking.error)} onRetry={() => void blocking.refetch()} />
              ) : !data || !day || !today || !nowWall ? (
                <div aria-busy="true">
                  <LoadingStatus label="Loading calendar" />
                  <CalendarSkeleton view={view} />
                </div>
              ) : empty ? (
                <div className={cn(card, "grid justify-items-center gap-2 px-6 py-10 text-center")}>
                  <CalendarDays className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
                  <h2 className="m-0 text-base font-semibold text-ink">No meetings {view === "day" ? "on this day" : `this ${view}`}</h2>
                  <p className="m-0 max-w-md text-sm text-ink-muted">
                    {canWrite ? "Schedule one with a customer, and mark afterwards how it went." : "Meetings appear here once someone plans them."}
                  </p>
                  {canWrite && <div className="mt-2">{newMeeting}</div>}
                </div>
              ) : (
                <>
                  {list.data?.truncated && <ErrorState tone="warning" message="This view has more than 1,000 meetings, and the later ones are missing. Choose a shorter time or fewer people." />}
                  <CalendarGrid view={view} day={day} today={today} nowWall={nowWall} data={data} onOpen={openMeeting} onDay={(one) => goDay(one, "day")} />
                </>
              )}
            </div>
            {canWrite && zone && today && <NeedsOutcome workspaceId={workspaceId} zone={zone} today={today} now={now} onOpen={openMeeting} onSaved={setToast} />}
          </div>
        </div>
      )}

      {creating && zone && day && myself && (
        <MeetingDialog
          workspaceId={workspaceId}
          zone={zone}
          day={day}
          me={myself}
          colleagues={colleagues}
          targetTypes={targetTypes}
          onClose={() => setCreating(false)}
          onSaved={(message) => {
            setCreating(false);
            setToast(message);
          }}
        />
      )}
      {editing && zone && day && myself && (
        <EditMeeting
          workspaceId={workspaceId}
          meetingId={editing}
          zone={zone}
          day={day}
          me={myself}
          colleagues={colleagues}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setToast(message);
          }}
        />
      )}
      {canceling && (
        <CancelMeeting
          workspaceId={workspaceId}
          meeting={canceling}
          onClose={() => setCanceling(null)}
          onCanceled={() => {
            setCanceling(null);
            go({ meeting: null }, "replace");
            setToast("Meeting canceled.");
          }}
        />
      )}
      {openId && zone && !editing && !canceling && (
        <MeetingDetails
          workspaceId={workspaceId}
          meetingId={openId}
          zone={zone}
          now={now}
          canWrite={canWrite}
          onClose={() => go({ meeting: null }, "replace")}
          onEdit={(meeting) => setEditing(meeting.id)}
          onCancel={setCanceling}
          onSaved={(message) => {
            go({ meeting: null }, "replace");
            setToast(message);
          }}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

/** Edits the latest version known: after a conflict, the one others saved. */
function EditMeeting({ workspaceId, meetingId, ...rest }: { workspaceId: string; meetingId: string; zone: string; day: string; me: Colleague; colleagues: readonly Colleague[]; onClose: () => void; onSaved: (message: string) => void }) {
  const { data } = useMeeting(workspaceId, meetingId);
  return data ? <MeetingDialog workspaceId={workspaceId} meeting={data} targetTypes={[]} {...rest} /> : null;
}

function CancelMeeting({ workspaceId, meeting, onClose, onCanceled }: { workspaceId: string; meeting: Meeting; onClose: () => void; onCanceled: () => void }) {
  const latest = useMeeting(workspaceId, meeting.id).data ?? meeting;
  const command = useMeetingCommand(workspaceId, (_: null) => calendarApi.setOutcome(workspaceId, latest, "CANCELED"));
  const tellsCustomer = latest.customer && Date.parse(latest.endsAt) > Date.now();
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Cancel this meeting?"
      description={`"${latest.title}" stays in the calendar as canceled and can't be planned again. ${tellsCustomer ? `${latest.customer?.email ?? "The customer"} gets an email about it.` : "Nobody is reminded of it."}`}
      cancelLabel="Keep meeting"
      confirmLabel="Cancel meeting"
      pendingLabel="Canceling…"
      pending={command.isPending}
      error={command.error && meetingFailure(command.error)}
      onConfirm={() => command.mutate(null, { onSuccess: onCanceled })}
    />
  );
}

/** The reader's own meetings that are over and were not marked yet. It waits quietly: the calendar shows its own state. */
function NeedsOutcome({ workspaceId, zone, today, now, onOpen, onSaved }: { workspaceId: string; zone: string; today: string; now: Date; onOpen: (meetingId: string) => void; onSaved: (message: string) => void }) {
  const range = useMemo(() => {
    const from = fromZonedInput(`${addDays(today, -OUTCOME_DAYS)}T00:00`, zone);
    const to = fromZonedInput(`${addDays(today, 1)}T00:00`, zone);
    return from && to ? { from, to, whose: { kind: "me" as const } } : null;
  }, [today, zone]);
  const list = useMeetings(workspaceId, range, true);
  const waiting = (list.data?.data ?? []).filter((meeting) => meeting.status === "SCHEDULED" && Date.parse(meeting.endsAt) <= now.getTime()).reverse();
  const failed = failureScope(list) === "load";
  // A meeting leaves the list with the button that was pressed; the focus goes on to what is left.
  const focused = useRef(false);
  const count = useRef(waiting.length);
  useEffect(() => {
    if (waiting.length < count.current && focused.current) rescueFocus("needs-outcome", "calendar-tab-calendar");
    count.current = waiting.length;
  }, [waiting.length]);
  // A refused meeting leaves the list with its own message, so the list says why it is gone.
  const [refused, setRefused] = useState<string | null>(null);
  if (waiting.length === 0 && !failed && !refused) return null;
  return (
    <section
      aria-labelledby="needs-outcome"
      className={card}
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={(event) => {
        // Nothing takes over from a button that is disabled or gone.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) focused.current = false;
      }}
    >
      <h2 id="needs-outcome" tabIndex={-1} className="m-0 border-b border-border-subtle px-4 py-3 text-sm font-semibold text-ink">
        Needs an outcome
      </h2>
      {failed ? (
        <div className="p-4">
          <ErrorState message={failureMessage(list.error)} requestId={failureReference(list.error)} onRetry={() => void list.refetch()} />
        </div>
      ) : (
        <ul className="m-0 grid list-none p-0">
          {refused && (
            <li className="p-4">
              <ErrorState tone="warning" message={refused} />
            </li>
          )}
          {waiting.slice(0, OUTCOMES_LISTED).map((meeting) => (
            <li key={meeting.id} className="grid gap-2 border-t border-border-subtle px-4 py-3 first:border-t-0">
              <div className="grid min-w-0 gap-0.5 text-sm">
                <button type="button" onClick={() => onOpen(meeting.id)} className="record-link cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-sm">
                  {meeting.title}
                </button>
                <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                  {formatDueFull(meeting.startsAt, zone)}
                  {meeting.targetName && `, ${meeting.targetName}`}
                </span>
              </div>
              <OutcomeButtons
                workspaceId={workspaceId}
                meeting={meeting}
                small
                onSaved={(message) => {
                  setRefused(null);
                  onSaved(message);
                }}
                onClosed={() => setRefused(`"${meeting.title}" was already completed, missed or canceled.`)}
              />
            </li>
          ))}
          {waiting.length > OUTCOMES_LISTED && <li className="border-t border-border-subtle px-4 py-3 text-xs text-ink-muted">{waiting.length - OUTCOMES_LISTED} more after these</li>}
        </ul>
      )}
    </section>
  );
}
