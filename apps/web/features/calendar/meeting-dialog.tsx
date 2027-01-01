"use client";
import {
  attendeesMessage,
  defaultReminderMinutes,
  endBeforeStartMessage,
  maxAttendees,
  meetingFieldRules,
  meetingTargetTypes,
  meetingTimeMessage,
  meetingTimeProblem,
  reminderMinuteOptions,
  tooLongMessage,
  type MeetingTargetType,
} from "@folio/contracts/calendar";
import { earliestDate } from "@folio/contracts/customers";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { DateField } from "../../components/shared/date-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { clock12, parseClock } from "../../lib/clock";
import { fromZonedInput, searchRecords, toZonedInput } from "../engagement/public";
import { ApiFailure, timeZones, useSession } from "../tenancy/public";
import { calendarApi, type CreateMeetingBody, type Meeting, type MeetingChanges } from "./api";
import { meetingFailure, reminderLabel, targetNoun } from "./labels";
import { useMeetingCommand } from "./queries";
import { addMinutes, endWall, suggestedStart, timeEdited } from "./range";

export interface Colleague {
  id: string;
  name: string;
}
type Field = "title" | "date" | "start" | "end" | "timeZone" | "location" | "notes" | "attendees" | "target" | "reminder" | "inviteCustomer";
type Errors = Partial<Record<Field, string>>;
/** As the form lists them, for the first one to correct. */
const fieldOrder: readonly Field[] = ["title", "date", "start", "end", "timeZone", "location", "target", "inviteCustomer", "attendees", "reminder", "notes"];
/** After the messages are in the page and the form can be used again, so that a screen reader reads the field with its error. */
const focusFirst = (errors: Errors) =>
  requestAnimationFrame(() => {
    const first = fieldOrder.find((field) => errors[field]);
    if (first) document.getElementById(`meeting-${first}`)?.focus();
  });
interface LinkedRecord {
  type: MeetingTargetType;
  id: string;
  name: string;
}

/** The server's word on a field, on the field that shows it. */
function serverErrors(error: unknown): Errors {
  if (!(error instanceof ApiFailure) || error.status !== 400) return {};
  const at: Record<string, Field> = {
    title: "title", startsAt: "start", endsAt: "end", timeZone: "timeZone", location: "location", notes: "notes",
    attendeeMembershipIds: "attendees", target: "target", reminderMinutes: "reminder", inviteCustomer: "inviteCustomer",
  };
  const found: Errors = {};
  for (const [key, message] of Object.entries(error.details)) {
    const field = at[key.split(/[.[]/)[0] ?? ""];
    if (field) found[field] ??= message;
  }
  if (error.code === "INACTIVE_MEMBER") found.attendees = "Someone you chose is no longer active in this workspace. Remove them and try again.";
  return found;
}

/**
 * Schedules a meeting, or changes one. Times are read on the clock of the zone chosen here, first the workspace's. An
 * end that is not after the start is on the next day, so a meeting can run past midnight. Editing sends only what
 * changed; the record it is about stays.
 */
export function MeetingDialog({
  workspaceId,
  zone,
  day,
  me,
  meeting,
  colleagues,
  targetTypes,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  zone: string;
  /** The day on screen, where a new meeting starts out. */
  day: string;
  me: Colleague;
  meeting?: Meeting | undefined;
  /** The active members the reader knows of. */
  colleagues: readonly Colleague[];
  /** The kinds of record the reader may see. */
  targetTypes: readonly MeetingTargetType[];
  onClose: () => void;
  onSaved: (message: string, meeting: Meeting) => void;
}) {
  const initial = useMemo(() => {
    if (meeting) {
      const [start, end] = [toZonedInput(new Date(meeting.startsAt), meeting.timeZone), toZonedInput(new Date(meeting.endsAt), meeting.timeZone)];
      return {
        title: meeting.title, date: start.slice(0, 10), start: clock12(start.slice(11)), end: clock12(end.slice(11)), timeZone: meeting.timeZone,
        location: meeting.location ?? "", notes: meeting.notes ?? "", reminder: String(meeting.reminderMinutes), inviteCustomer: false,
      };
    }
    const { date, time } = suggestedStart(day, toZonedInput(new Date(), zone));
    return { title: "", date, start: clock12(time), end: clock12(addMinutes(time, 30)), timeZone: zone, location: "", notes: "", reminder: String(defaultReminderMinutes), inviteCustomer: false };
  }, [meeting, day, zone]);
  const [fields, setFields] = useState(initial);
  const [attendees, setAttendees] = useState<Colleague[]>(() => (meeting ? meeting.attendees.map((one) => ({ id: one.membershipId, name: one.name })) : [me]));
  const [aboutType, setAboutType] = useState<MeetingTargetType | "">("");
  const [record, setRecord] = useState<LinkedRecord | null>(null);
  const [errors, setErrors] = useState<Errors>({});
  const create = useMeetingCommand(workspaceId, (body: CreateMeetingBody) => calendarApi.create(workspaceId, body));
  const update = useMeetingCommand(workspaceId, ({ current, changes }: { current: Meeting; changes: MeetingChanges }) => calendarApi.update(workspaceId, current, changes));
  const save = meeting ? update : create;
  const failure = save.error && Object.keys(serverErrors(save.error)).length === 0 ? meetingFailure(save.error) : null;

  // After a conflict the newer version arrives: the fields show it, and the message above them says why they changed.
  const shownVersion = useRef(meeting?.version);
  useEffect(() => {
    if (!meeting || shownVersion.current === meeting.version) return;
    shownVersion.current = meeting.version;
    setFields(initial);
    setAttendees(meeting.attendees.map((one) => ({ id: one.membershipId, name: one.name })));
    setErrors({});
  }, [meeting, initial]);

  const set = <K extends keyof typeof fields>(field: K, value: (typeof fields)[K]) => {
    setFields((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  };
  const target = meeting?.target ?? (record && { type: record.type, id: record.id });
  const known = meeting?.attendees.map((one) => one.membershipId) ?? [];
  const attendeesChanged = known.length !== attendees.length || attendees.some((one) => !known.includes(one.id));
  const dirty = Boolean(record) || (meeting ? attendeesChanged : attendees.length !== 1) || (Object.keys(initial) as Array<keyof typeof initial>).some((key) => fields[key] !== initial[key]);
  const [start, end] = [parseClock(fields.start), parseClock(fields.end)];
  const nextDay = Boolean(start && end && end < start);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Errors = {};
    const title = meetingFieldRules.title.safeParse(fields.title);
    if (!title.success) found.title = title.error.issues[0]?.message ?? "Enter a title.";
    const location = meetingFieldRules.location.safeParse(fields.location);
    if (!location.success) found.location = location.error.issues[0]?.message ?? "Use up to 500 characters.";
    const notes = meetingFieldRules.notes.safeParse(fields.notes);
    if (!notes.success) found.notes = notes.error.issues[0]?.message ?? "Use up to 5,000 characters.";
    if (!start) found.start = "Enter a time, such as 9:00 AM.";
    if (!end) found.end = "Enter a time, such as 9:30 AM.";
    const kept = meeting && !timeEdited(initial, fields) ? meeting : null;
    const startsAt = kept ? kept.startsAt : start && fromZonedInput(`${fields.date}T${start}`, fields.timeZone);
    const endsAt = kept ? kept.endsAt : start && end && startsAt ? fromZonedInput(end === start ? `${fields.date}T${end}` : endWall(fields.date, start, end), fields.timeZone) : null;
    if (start && !startsAt) found.date = meetingTimeMessage;
    else if (fields.date < earliestDate) found.date = "Choose a date from 2000 on.";
    if (startsAt && endsAt) {
      const problem = meetingTimeProblem(new Date(startsAt), new Date(endsAt));
      // An end on the next day that makes it too long was most likely meant to be on the same one.
      if (problem) found.end = nextDay && problem === tooLongMessage ? endBeforeStartMessage : problem;
    }
    if (aboutType && !record) found.target = `Choose the ${targetNoun[aboutType].toLowerCase()}, or choose Nothing.`;
    if (attendees.length < 1 || attendees.length > maxAttendees) found.attendees = attendeesMessage;
    setErrors(found);
    if (Object.keys(found).length > 0 || !startsAt || !endsAt || !title.success || !location.success || !notes.success) {
      focusFirst(found);
      return;
    }
    const attendeeMembershipIds = attendees.map((one) => one.id);
    const onError = (error: unknown) => {
      const refused = serverErrors(error);
      setErrors(refused);
      focusFirst(refused);
    };
    if (!meeting) {
      const body: CreateMeetingBody = {
        title: title.data, startsAt, endsAt, timeZone: fields.timeZone, attendeeMembershipIds, reminderMinutes: Number(fields.reminder) as Meeting["reminderMinutes"],
        ...(location.data ? { location: location.data } : {}),
        ...(notes.data ? { notes: notes.data } : {}),
        ...(record ? { target: { type: record.type, id: record.id } } : {}),
        ...(fields.inviteCustomer && record ? { inviteCustomer: true } : {}),
      };
      create.mutate(body, { onSuccess: (saved) => onSaved("Meeting scheduled.", saved), onError });
      return;
    }
    const moved = Date.parse(startsAt) !== Date.parse(meeting.startsAt) || Date.parse(endsAt) !== Date.parse(meeting.endsAt);
    const changes: MeetingChanges = {
      ...(title.data !== meeting.title ? { title: title.data } : {}),
      ...(moved ? { startsAt, endsAt } : {}),
      ...(fields.timeZone !== meeting.timeZone ? { timeZone: fields.timeZone } : {}),
      ...(location.data !== meeting.location ? { location: location.data } : {}),
      ...(notes.data !== meeting.notes ? { notes: notes.data } : {}),
      ...(attendeesChanged ? { attendeeMembershipIds } : {}),
      ...(Number(fields.reminder) !== meeting.reminderMinutes ? { reminderMinutes: Number(fields.reminder) as Meeting["reminderMinutes"] } : {}),
      ...(fields.inviteCustomer ? { inviteCustomer: true } : {}),
    };
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    update.mutate({ current: meeting, changes }, { onSuccess: (saved) => onSaved(moved ? "Meeting moved." : "Meeting saved.", saved), onError });
  };

  const addable = colleagues.filter((one) => !attendees.some((chosen) => chosen.id === one.id));
  return (
    <Dialog open onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent title={meeting ? "Edit meeting" : "New meeting"} description="Fields marked * are required." unsaved={dirty} className="w-[min(36rem,calc(100vw-2rem))]">
        <form noValidate className="grid gap-5" onSubmit={submit}>
          {failure && <ErrorState tone={failure.stale ? "warning" : "danger"} message={failure.message} requestId={failure.requestId} />}
          <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-4 border-0 p-0">
            <FormField id="meeting-title" label="Title" required autoComplete="off" value={fields.title} error={errors.title} onChange={(event) => set("title", event.target.value)} />
            <div className="grid min-w-0 gap-4 md:grid-cols-[minmax(0,1fr)_8rem_8rem]">
              <DateField id="meeting-date" label="Date" required min={earliestDate} value={fields.date} error={errors.date} onValueChange={(value) => set("date", value)} />
              <TimeField id="meeting-start" label="Start" value={fields.start} error={errors.start} onChange={(value) => set("start", value)} />
              <TimeField id="meeting-end" label="End" value={fields.end} error={errors.end} hint={nextDay ? "On the next day" : undefined} onChange={(value) => set("end", value)} />
            </div>
            <ComboboxField
              id="meeting-timeZone"
              label="Time zone"
              required
              value={fields.timeZone}
              selectedLabel={fields.timeZone}
              onChange={(value) => set("timeZone", value)}
              options={timeZones()}
              searchPlaceholder="Search time zones"
              emptyText="No time zone matches."
              error={errors.timeZone}
              disabled={save.isPending}
            />
            <FormField
              id="meeting-location"
              label="Location or link"
              autoComplete="off"
              value={fields.location}
              error={errors.location}
              onChange={(event) => set("location", event.target.value)}
            />
            {meeting ? (
              target && (
                <p className="m-0 text-sm text-ink-muted">
                  About {meeting.targetName ?? `a ${targetNoun[target.type].toLowerCase()} you don't have access to`}. The record stays the same.
                </p>
              )
            ) : (
              <AboutField
                workspaceId={workspaceId}
                types={targetTypes}
                type={aboutType}
                onType={setAboutType}
                value={record}
                error={errors.target}
                disabled={save.isPending}
                onChange={(next) => {
                  setRecord(next);
                  if (!next) set("inviteCustomer", false);
                  setErrors((current) => ({ ...current, target: undefined, inviteCustomer: undefined }));
                }}
              />
            )}
            {meeting?.customer ? (
              <p className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">{meeting.customer.email ?? "The customer"} is invited, and gets an email when the title, time or location changes.</p>
            ) : (
              target &&
              meeting?.targetName !== null && (
                <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1">
                  <Checkbox
                    id="meeting-inviteCustomer"
                    className="mt-0.5"
                    checked={fields.inviteCustomer}
                    aria-invalid={Boolean(errors.inviteCustomer)}
                    aria-describedby={errors.inviteCustomer ? "meeting-invite-error" : "meeting-invite-hint"}
                    onCheckedChange={(next) => set("inviteCustomer", next === true)}
                  />
                  <label htmlFor="meeting-inviteCustomer" className="text-sm text-ink">
                    Email an invitation to the customer
                  </label>
                  {errors.inviteCustomer ? (
                    <span role="alert" id="meeting-invite-error" className="col-start-2 text-meta text-danger">
                      {errors.inviteCustomer}
                    </span>
                  ) : (
                    <span id="meeting-invite-hint" className="col-start-2 text-meta text-ink-subtle">
                      Sent by Folio with a calendar file{target.type === "deal" ? ", to the deal's primary contact" : ""}. Your notes are not included.
                    </span>
                  )}
                </div>
              )
            )}
            <fieldset aria-describedby={errors.attendees ? "meeting-attendees-error" : undefined} className="m-0 grid min-w-0 gap-2 border-0 p-0">
              <legend className="label-required mb-1.5 p-0 text-meta font-medium text-ink">Team members</legend>
              <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
                {attendees.map((one) => (
                  <li key={one.id} className="inline-flex h-8 max-w-full items-center gap-1 rounded-inline bg-surface-muted pl-2.5 text-sm text-ink">
                    <span className="truncate">{one.id === me.id ? `${one.name} (you)` : one.name}</span>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Remove ${one.name}`}
                      onClick={() => {
                        setAttendees((current) => current.filter((other) => other.id !== one.id));
                        setErrors((current) => ({ ...current, attendees: undefined }));
                        document.getElementById("meeting-attendees")?.focus();
                      }}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </li>
                ))}
              </ul>
              <ComboboxField
                id="meeting-attendees"
                label="Add a team member"
                hideLabel
                value=""
                onChange={(id) => {
                  const chosen = colleagues.find((one) => one.id === id);
                  if (chosen) setAttendees((current) => [...current, chosen]);
                  setErrors((current) => ({ ...current, attendees: undefined }));
                }}
                options={addable.map((one) => ({ value: one.id, label: one.name }))}
                placeholder="Add a team member"
                searchPlaceholder="Search members"
                emptyText="No other member matches."
                disabled={save.isPending || attendees.length >= maxAttendees}
              />
              {errors.attendees && (
                <span role="alert" id="meeting-attendees-error" className="text-meta text-danger">
                  {errors.attendees}
                </span>
              )}
            </fieldset>
            <SelectField
              id="meeting-reminder"
              label="Remind team members"
              value={fields.reminder}
              onValueChange={(value) => set("reminder", value)}
              options={reminderMinuteOptions.map((minutes) => ({ value: String(minutes), label: reminderLabel(minutes) }))}
              hint="In Folio's notifications."
              error={errors.reminder}
            />
            <div className="grid gap-1.5">
              <label htmlFor="meeting-notes" className="text-meta font-medium text-ink">
                Notes
              </label>
              <Textarea
                id="meeting-notes"
                rows={3}
                value={fields.notes}
                aria-invalid={Boolean(errors.notes)}
                aria-describedby={errors.notes ? "meeting-notes-error" : "meeting-notes-hint"}
                onChange={(event) => set("notes", event.target.value)}
              />
              {errors.notes ? (
                <span role="alert" id="meeting-notes-error" className="text-meta text-danger">
                  {errors.notes}
                </span>
              ) : (
                <span id="meeting-notes-hint" className="text-meta text-ink-subtle">
                  For the team only.
                </span>
              )}
            </div>
          </fieldset>
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              {meeting ? "Save meeting" : "Schedule"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A time of day, typed as "9:00 AM", "9:00am" or "16:05"; it reads back on the 12-hour clock once left. */
export function TimeField({
  id,
  label,
  value,
  error,
  hint,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error?: string | undefined;
  hint?: string | undefined;
  disabled?: boolean | undefined;
  onChange: (value: string) => void;
}) {
  return (
    <FormField
      id={id}
      label={label}
      required
      autoComplete="off"
      placeholder="9:00 AM"
      value={value}
      error={error}
      hint={hint}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value)}
      onBlur={() => {
        const time = parseClock(value);
        if (time) onChange(clock12(time));
      }}
    />
  );
}

/** What the meeting is about: nothing, or one record the reader can see, searched on the server. */
function AboutField({
  workspaceId,
  types,
  type,
  onType,
  value,
  error,
  disabled,
  onChange,
}: {
  workspaceId: string;
  types: readonly MeetingTargetType[];
  type: MeetingTargetType | "";
  onType: (type: MeetingTargetType | "") => void;
  value: LinkedRecord | null;
  error?: string | undefined;
  disabled?: boolean | undefined;
  onChange: (value: LinkedRecord | null) => void;
}) {
  const { identity } = useSession();
  const [active, setActive] = useState(false);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim().slice(0, 100)), 300);
    return () => window.clearTimeout(timer);
  }, [query]);
  const search = useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "meeting-record-search", type, debounced],
    queryFn: ({ signal }) => searchRecords(workspaceId, type as MeetingTargetType, debounced, signal),
    placeholderData: keepPreviousData,
    enabled: active && type !== "",
  });
  const noun = type && targetNoun[type].toLowerCase();
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-[10rem_minmax(0,1fr)]">
      <SelectField
        id="meeting-about"
        label="About"
        emptyLabel="Nothing"
        value={type}
        onValueChange={(next) => {
          onType(next as MeetingTargetType | "");
          setQuery("");
          setDebounced("");
          onChange(null);
        }}
        options={meetingTargetTypes.filter((one) => types.includes(one)).map((one) => ({ value: one, label: targetNoun[one] }))}
        disabled={disabled}
      />
      {type && (
        <ComboboxField
          key={type}
          id="meeting-target"
          label={targetNoun[type]}
          value={value?.id ?? ""}
          selectedLabel={value?.name}
          onChange={(id) => {
            const option = search.data?.find((item) => item.value === id);
            onChange(option ? { type, id, name: option.label } : null);
          }}
          onQueryChange={(next) => {
            setActive(true);
            setQuery(next);
          }}
          loading={search.isFetching || query.trim().slice(0, 100) !== debounced}
          options={search.data ?? []}
          placeholder={`Choose a ${noun}`}
          searchPlaceholder={`Search ${noun}s`}
          emptyText={search.isError ? "Records could not be loaded. Try again." : `No ${noun} you can see matches.`}
          error={error}
          disabled={disabled}
        />
      )}
    </div>
  );
}
