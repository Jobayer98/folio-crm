"use client";
import type { RefObject } from "react";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { ButtonSkeleton, FieldSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { useKeepFocus } from "../../lib/focus";
import { ApiFailure, failureMessage, failureReference, useTeams } from "../tenancy/public";
import type { InboxTicketSettings, TicketPriority } from "./api";
import { priorityOptions, ticketFailure } from "./labels";
import { useInboxTicketSettings, useSaveInboxTicketSettings } from "./queries";
import { refocus } from "./ticket-form";

interface Props {
  workspaceId: string;
  inbox: { id: string; name: string };
  onClose: () => void;
  onDone: (message: string) => void;
  returnFocusTo: RefObject<HTMLElement | null>;
}

/** Whether new conversations of an inbox become tickets, and with which priority and team. */
export function InboxTicketsDialog({ workspaceId, inbox, onClose, onDone, returnFocusTo }: Props) {
  const settings = useInboxTicketSettings(workspaceId, inbox.id);
  const save = useSaveInboxTicketSettings(workspaceId, inbox.id);
  const [draft, setDraft] = useState<InboxTicketSettings | null>(null);
  // The first answer is what the form starts from; one that arrives later must not change it under the member.
  const [stored, setStored] = useState<InboxTicketSettings | null>(null);
  if (!stored && settings.data && !settings.isFetching) {
    setStored(settings.data);
    setDraft(settings.data);
  }
  const dirty = Boolean(draft && stored && (draft.enabled !== stored.enabled || draft.defaultPriority !== stored.defaultPriority || draft.teamId !== stored.teamId));
  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent
        title={`Tickets from ${inbox.name}`}
        description="For a shared support address. New conversations become tickets when the customer writes."
        unsaved={dirty && !save.isPending}
        onCloseAutoFocus={refocus(returnFocusTo)}
      >
        {draft ? (
          <SettingsForm
            workspaceId={workspaceId}
            draft={draft}
            onChange={setDraft}
            pending={save.isPending}
            error={save.error}
            onSubmit={() => {
              if (!dirty) return onClose();
              save.mutate(draft, {
                onSuccess: (saved) => {
                  onDone(saved.enabled ? `New conversations in ${inbox.name} become tickets.` : `${inbox.name} no longer creates tickets.`);
                  onClose();
                },
              });
            }}
          />
        ) : settings.error ? (
          <ErrorState message={failureMessage(settings.error)} requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />
        ) : (
          <div aria-busy="true">
            <LoadingStatus label="Loading ticket settings" />
            <div aria-hidden="true" className="grid gap-5">
              <div className="grid gap-1">
                <TextSkeleton className="w-56" />
                <TextSkeleton className="w-full" />
                <TextSkeleton className="w-3/5" />
              </div>
              <FieldSkeleton label="Priority" required kind="select" hint />
              <FieldSkeleton label="Team" kind="select" hint />
              <ButtonSkeleton primary className="w-24 justify-self-end" />
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({
  workspaceId,
  draft,
  onChange,
  pending,
  error,
  onSubmit,
}: {
  workspaceId: string;
  draft: InboxTicketSettings;
  onChange: (next: InboxTicketSettings) => void;
  pending: boolean;
  error: unknown;
  onSubmit: () => void;
}) {
  const teams = useTeams(workspaceId);
  useKeepFocus(pending);
  const refusal = error instanceof ApiFailure ? error : null;
  const teamError = refusal?.details.teamId;
  const conflict = refusal?.code === "VERSION_CONFLICT";
  const failure = teamError ? null : ticketFailure(error);
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {failure && (
        <ErrorState
          tone={failure.tone}
          message={conflict ? "Someone else changed these settings, so nothing was saved. Close this window and open it again to see them." : failure.message}
          requestId={failure.requestId}
        />
      )}
      <div className="flex items-start gap-2 text-sm">
        <Checkbox
          id="inbox-tickets-enabled"
          className="mt-0.5"
          checked={draft.enabled}
          disabled={pending}
          onCheckedChange={(next) => onChange({ ...draft, enabled: next === true })}
          aria-describedby="inbox-tickets-enabled-hint"
        />
        <span className="grid gap-0.5">
          <label htmlFor="inbox-tickets-enabled">Create a ticket for each new conversation</label>
          <span id="inbox-tickets-enabled-hint" className="text-ink-muted">
            Emails that arrived before this was turned on stay as they are. An unknown sender's ticket starts once the conversation is linked to a contact.
          </span>
        </span>
      </div>
      <SelectField
        id="inbox-tickets-priority"
        label="Priority"
        required
        value={draft.defaultPriority}
        options={priorityOptions}
        disabled={pending}
        onValueChange={(next) => onChange({ ...draft, defaultPriority: next as TicketPriority })}
        hint="What these tickets start with."
      />
      <SelectField
        id="inbox-tickets-team"
        label="Team"
        emptyLabel="No team"
        value={draft.teamId ?? ""}
        options={(teams.data ?? []).map((team) => ({ value: team.teamId, label: team.name }))}
        disabled={pending || !teams.data}
        onValueChange={(next) => onChange({ ...draft, teamId: next || null })}
        hint={teams.error && !teams.data ? "Teams could not be loaded. Close and try again." : "The team that handles these tickets, and so can see them."}
        error={teamError}
      />
      <DialogFooter>
        <DialogClose asChild>
          <Button disabled={pending}>Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" pending={pending} pendingLabel="Saving…">
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
