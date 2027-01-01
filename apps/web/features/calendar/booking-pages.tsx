"use client";
import { bookingLimits, bookingQuestionKeys, bookingQuestionLabels } from "@folio/contracts/booking";
import { CalendarPlus, ExternalLink, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CopyField } from "../../components/shared/copy-field";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { ApiFailure, failureMessage, failureReference, failureScope, useSession } from "../tenancy/public";
import type { BookingPage } from "./api";
import { draftOf, newType, readDraft, type Ask, type TypeDraft } from "./booking-form";
import { BookingPagesSkeleton } from "./calendar-skeleton";
import { useBookingPages, useSaveBookingPage } from "./queries";

const card = "rounded-surface border border-border-subtle bg-surface";
const asks = [
  { value: "no", label: "Don't ask" },
  { value: "optional", label: "Optional" },
  { value: "required", label: "Required" },
] satisfies Array<{ value: Ask; label: string }>;

/** Whose page: the reader's own or a team's. */
interface Owner {
  teamId: string | null;
  name: string;
  page: BookingPage | undefined;
}

/** Where customers book a time: the reader's own page and those of the teams they lead. */
export function BookingPages({ workspaceId, onSaved, onOpenHours }: { workspaceId: string; onSaved: (message: string) => void; onOpenHours: () => void }) {
  const { identity } = useSession();
  const query = useBookingPages(workspaceId);
  const [editing, setEditing] = useState<{ teamId: string | null } | null>(null);
  const edited = useRef<string | null>(null);

  // The form took the button's place; closing it gives the focus back to where the reader was.
  useEffect(() => {
    if (editing || edited.current === null) return;
    document.getElementById(edited.current)?.focus();
    edited.current = null;
  }, [editing]);

  if (failureScope(query) === "load") return <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />;
  if (!query.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading booking pages" />
        <BookingPagesSkeleton />
      </div>
    );
  }
  const { data: pages, teams } = query.data;
  const owners: Owner[] = [
    { teamId: null, name: identity.name, page: pages.find((page) => page.teamId === null) },
    ...teams.map((team) => ({ teamId: team.id, name: team.name, page: pages.find((page) => page.teamId === team.id) })),
  ];
  const owner = editing && owners.find((one) => one.teamId === editing.teamId);
  if (owner) {
    return (
      <BookingPageForm
        key={owner.teamId}
        workspaceId={workspaceId}
        owner={owner}
        onClose={() => setEditing(null)}
        onSaved={(page) => {
          setEditing(null);
          onSaved(page.active ? "Booking page published." : "Booking page saved. It is not published.");
        }}
      />
    );
  }
  return (
    <div className="grid min-w-0 max-w-work gap-4">
      <p className="m-0 max-w-2xl text-sm text-ink-muted">
        Share a page where customers pick a free time. Folio adds the meeting to your calendar, finds the customer or creates a lead, and emails them the details.
      </p>
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      <ul className="m-0 grid min-w-0 list-none gap-4 p-0">
        {owners.map((one) => {
          const id = `booking-edit-${one.teamId ?? "own"}`;
          return (
            <OwnerCard
              key={id}
              owner={one}
              buttonId={id}
              onOpenHours={onOpenHours}
              onEdit={() => {
                edited.current = id;
                setEditing({ teamId: one.teamId });
              }}
            />
          );
        })}
      </ul>
    </div>
  );
}

function OwnerCard({ owner: { teamId, name, page }, buttonId, onEdit, onOpenHours }: { owner: Owner; buttonId: string; onEdit: () => void; onOpenHours: () => void }) {
  const title = teamId ? name : "Your page";
  return (
    <li className={`${card} grid min-w-0 gap-3 px-4 py-4`}>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <h2 className="m-0 min-w-0 text-base font-semibold text-ink [overflow-wrap:anywhere]">{title}</h2>
        {page && <Badge tone={page.active ? "success" : "neutral"}>{page.active ? "Published" : "Not published"}</Badge>}
        <Button id={buttonId} className="ml-auto" aria-label={page ? `Edit booking page: ${title}` : `Create booking page: ${title}`} onClick={onEdit}>
          {!page && <CalendarPlus aria-hidden="true" />}
          {page ? "Edit" : "Create page"}
        </Button>
      </div>
      {page ? (
        <>
          {page.active && !page.hasHours && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-control bg-warning-tint px-4 py-3 text-sm text-ink">
              <span className="min-w-0 flex-1 basis-64">
                {teamId ? "Nobody in this team has set working hours, so the page has no free times." : "You have not set working hours, so the page has no free times."}
              </span>
              {!teamId && (
                <Button size="sm" onClick={onOpenHours}>
                  Set working hours
                </Button>
              )}
            </div>
          )}
          <p className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">{page.meetingTypes.map((type) => `${type.name}, ${type.durationMinutes} min`).join(" · ")}</p>
          {page.active && (
            <div className="grid justify-items-start gap-2">
              <div className="w-full max-w-xl">
                <CopyField id={`${buttonId}-link`} label="Link to share" value={page.url} />
              </div>
              <a href={page.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium">
                Open the page
                <ExternalLink className="size-3.5" aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </div>
          )}
        </>
      ) : (
        <p className="m-0 text-sm text-ink-muted">{teamId ? "Bookings go to the team's members in turn, among those who are free." : "Customers book a time with you."}</p>
      )}
    </li>
  );
}

function BookingPageForm({ workspaceId, owner, onClose, onSaved }: { workspaceId: string; owner: Owner; onClose: () => void; onSaved: (page: BookingPage) => void }) {
  const { teamId } = owner;
  // As it was opened: a newer version read meanwhile must not be overwritten unseen.
  const [page] = useState(owner.page);
  const save = useSaveBookingPage(workspaceId);
  const [draft, setDraft] = useState(() => draftOf(page, owner.name));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const show = (next: Record<string, string>) => {
    setErrors(next);
    // After the messages are in the page, so that a screen reader reads the field with its error.
    requestAnimationFrame(() => document.querySelector<HTMLElement>("#booking-page-form [aria-invalid=true]")?.focus());
  };
  const changeType = (key: number, change: Partial<TypeDraft>) => {
    setDraft((current) => ({ ...current, types: current.types.map((type) => (type.key === key ? { ...type, ...change } : type)) }));
    setErrors({});
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const result = readDraft(draft, { teamId, version: page?.version });
    if ("errors" in result) return show(result.errors);
    setErrors({});
    save.mutate(result.input, {
      onSuccess: onSaved,
      onError: (error) => error instanceof ApiFailure && error.code === "ADDRESS_TAKEN" && show({ slug: "Another page of this workspace has this address." }),
    });
  };
  const failure = save.error && !(save.error instanceof ApiFailure && save.error.code === "ADDRESS_TAKEN") ? save.error : null;
  const moved = page?.active && draft.slug.trim() !== page.slug;

  return (
    <form id="booking-page-form" noValidate className="grid max-w-record min-w-0 gap-6" onSubmit={submit}>
      <div className="grid gap-1">
        <h2 ref={heading} tabIndex={-1} className="m-0 text-lg font-semibold text-ink outline-none">
          {page ? "Edit" : "New"} booking page{teamId ? `: ${owner.name}` : ""}
        </h2>
        <p className="m-0 text-sm text-ink-muted">Fields marked * are required.</p>
      </div>
      <fieldset disabled={save.isPending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
        <div className={`${card} grid gap-5 px-5 py-5`}>
          <div className="flex items-start gap-3">
            <Switch id="booking-active" className="mt-0.5" checked={draft.active} disabled={save.isPending} onCheckedChange={(active) => setDraft((current) => ({ ...current, active }))} />
            <label htmlFor="booking-active" className="grid text-sm text-ink">
              <span className="font-medium">Published</span>
              <span className="text-ink-muted">When off, the page says it is not taking bookings.</span>
            </label>
          </div>
          <FormField
            id="booking-slug"
            label="Page address"
            required
            maxLength={bookingLimits.slug}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={draft.slug}
            error={errors.slug}
            hint={moved ? "The old link stops working as soon as you save." : "The last part of the link, such as intro-call."}
            onChange={(event) => {
              setDraft((current) => ({ ...current, slug: event.target.value }));
              setErrors({});
            }}
          />
        </div>
        {draft.types.map((type, index) => (
          <TypeFields
            key={type.key}
            type={type}
            place={index}
            errors={errors}
            disabled={save.isPending}
            onChange={(change) => changeType(type.key, change)}
            onRemove={
              draft.types.length > 1
                ? () => {
                    setDraft((current) => ({ ...current, types: current.types.filter((one) => one.key !== type.key) }));
                    setErrors({});
                    document.getElementById("booking-add-type")?.focus();
                  }
                : undefined
            }
          />
        ))}
        <div>
          <Button id="booking-add-type" aria-disabled={draft.types.length >= bookingLimits.types} onClick={() => {
            if (draft.types.length >= bookingLimits.types) return;
            const added = newType();
            setDraft((current) => ({ ...current, types: [...current.types, added] }));
            requestAnimationFrame(() => document.getElementById(`booking-type-${added.key}-name`)?.focus());
          }}>
            <Plus aria-hidden="true" />
            Add a meeting type
          </Button>
          {draft.types.length >= bookingLimits.types && <p className="m-0 mt-2 text-xs text-ink-muted">A page has up to {bookingLimits.types} meeting types.</p>}
        </div>
      </fieldset>
      {errors.meetingTypes && <ErrorState message={errors.meetingTypes} />}
      {failure && <ErrorState message={failure instanceof ApiFailure && failure.code === "VERSION_CONFLICT" ? "This page changed since you opened it. Cancel and open it again to see the latest version." : failureMessage(failure)} requestId={failureReference(failure)} />}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
          {draft.active ? "Save and publish" : "Save"}
        </Button>
        <Button disabled={save.isPending} onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function TypeFields({ type, place, errors, disabled, onChange, onRemove }: {
  type: TypeDraft;
  place: number;
  errors: Readonly<Record<string, string>>;
  disabled: boolean;
  onChange: (change: Partial<TypeDraft>) => void;
  onRemove: (() => void) | undefined;
}) {
  const id = `booking-type-${type.key}`;
  const error = (field: string) => errors[`meetingTypes.${place}.${field}`];
  const number = (field: "minutes" | "horizon" | "notice" | "before" | "after", label: string, name: string, hint: string, required = false) => (
    <FormField id={`${id}-${field}`} label={label} required={required} inputMode="numeric" autoComplete="off" value={type[field]} error={error(name)} hint={hint} onChange={(event) => onChange({ [field]: event.target.value })} />
  );
  return (
    <fieldset className={`${card} m-0 grid min-w-0 gap-5 px-5 py-5`}>
      <legend className="sr-only">Meeting type {place + 1}</legend>
      <div className="flex items-center justify-between gap-3">
        <span aria-hidden="true" className="text-sm font-semibold text-ink">
          Meeting type {place + 1}
        </span>
        {onRemove && (
          <Button size="sm" variant="ghost" aria-label={`Remove ${type.name.trim() || `meeting type ${place + 1}`}`} onClick={onRemove}>
            <Trash2 aria-hidden="true" />
            Remove
          </Button>
        )}
      </div>
      <FormField id={`${id}-name`} label="Name" required maxLength={bookingLimits.typeName} autoComplete="off" placeholder="Intro call" value={type.name} error={error("name")} hint="Customers see it on the page, in the email and in their calendar." onChange={(event) => onChange({ name: event.target.value })} />
      <div className="grid gap-5 sm:grid-cols-2">
        {number("minutes", "Length in minutes", "durationMinutes", `${bookingLimits.minMinutes} to ${bookingLimits.maxMinutes}`, true)}
        {number("horizon", "Days ahead", "horizonDays", `How far ahead people can book, up to ${bookingLimits.horizonDays}`, true)}
        {number("notice", "Notice in hours", "noticeHours", `How long before the start, up to ${bookingLimits.noticeHours}`)}
        <div className="grid grid-cols-2 gap-4">
          {number("before", "Free before", "bufferBeforeMinutes", "Minutes")}
          {number("after", "Free after", "bufferAfterMinutes", "Minutes")}
        </div>
      </div>
      <FormField id={`${id}-location`} label="Location or link" maxLength={500} autoComplete="off" value={type.location} error={error("location")} hint="Customers see it once they have booked." onChange={(event) => onChange({ location: event.target.value })} />
      <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
        <legend className="mb-1 p-0 text-meta font-medium text-ink">Questions</legend>
        <p className="m-0 text-xs text-ink-muted">Name and email are always asked.</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {bookingQuestionKeys.map((question) => (
            <SelectField
              key={question}
              id={`${id}-${question}`}
              label={bookingQuestionLabels[question]}
              value={type.asks[question]}
              options={asks}
              disabled={disabled}
              onValueChange={(value) => onChange({ asks: { ...type.asks, [question]: value as Ask } })}
            />
          ))}
        </div>
      </fieldset>
    </fieldset>
  );
}
