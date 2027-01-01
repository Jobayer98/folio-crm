"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useId, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { SelectField } from "../../components/shared/select-field";
import { BadgeSkeleton, TextSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { useKeepFocus } from "../../lib/focus";
import { formatInZone } from "../engagement/public";
import { useLead } from "../leads/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useModule, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { ChannelConsent, ConsentPersonType, PersonConsent } from "./api";
import { type ConsentDraft, chooseConsent, consentBody, consentChannelLabel, consentOrigin, consentStatusLabel, consentStatusTone } from "./consent-draft";
import { useConsent, useSetConsent } from "./queries";

const channels = ["EMAIL", "WHATSAPP"] as const;
const statuses = (["SUBSCRIBED", "UNSUBSCRIBED", "UNKNOWN"] as const).map((value) => ({ value, label: consentStatusLabel[value] }));
const refusals: Record<string, string> = {
  VERSION_CONFLICT: "This consent changed while you were editing. The latest state is shown, so choose again.",
  RECORD_ARCHIVED: "This record is archived. Restore it to record consent.",
  LEAD_CONVERTED: "This lead was converted. Record consent on its contact.",
};

/**
 * Whether the contact or lead whose page this is agreed to messages, per channel, with what it came from and every
 * change (BR-COM-022). Whoever sees the record sees this; the server says whether they may change it.
 */
export function ConsentPanel() {
  const workspaceId = useWorkspaceId();
  const { contactId, leadId } = useParams<{ contactId?: string; leadId?: string }>();
  const type: ConsentPersonType = contactId ? "contacts" : "leads";
  const id = contactId ?? leadId ?? "";
  const open = useModule(workspaceId, "conversations");
  const consent = useConsent(workspaceId, type, id, open && id !== "");
  const lead = useLead(workspaceId, id, open && type === "leads" && id !== "");
  const settings = useWorkspaceSettings(workspaceId);
  const [changing, setChanging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  // A custom role may not read the workspace's settings; its time zone is then the reader's own.
  const zone = settings.data?.timezone ?? (settings.error ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined);
  const failure = failureScope(consent);

  if (!open) return null;
  // A hidden or missing record is the page's to report.
  if (consent.error instanceof ApiFailure && consent.error.status === 404) return null;
  const ready = failure !== "load" && consent.data && zone;
  return (
    <section aria-labelledby="consent-title" aria-busy={failure !== "load" && !ready} className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-3">
        <h2 id="consent-title" className="m-0 text-sm font-semibold text-ink">
          Consent
        </h2>
        {ready && consent.data?.canChange && (
          <Button size="sm" aria-label="Change consent" onClick={() => setChanging(true)}>
            Change
          </Button>
        )}
      </div>
      {failure === "load" ? (
        <ErrorState message={failureMessage(consent.error)} requestId={failureReference(consent.error)} onRetry={() => void consent.refetch()} />
      ) : !consent.data || !zone ? (
        <>
          <LoadingStatus label="Loading consent" />
          <div aria-hidden="true" className="grid gap-4">
            {channels.map((channel) => (
              <div key={channel} className="grid gap-1">
                <div className="flex items-center justify-between gap-3 text-sm text-ink">
                  {consentChannelLabel[channel]}
                  <BadgeSkeleton />
                </div>
                <TextSkeleton line="h-4" className="w-40" />
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          {failure === "refresh" && <RefreshFailure requestId={failureReference(consent.error)} onRetry={() => void consent.refetch()} />}
          {lead.data?.convertedContactId && (
            <p className="m-0 text-sm text-ink-muted">
              This is what the lead answered before it was converted. <Link href={`/w/${workspaceId}/contacts/${lead.data.convertedContactId}`}>See its contact</Link> for the current answer.
            </p>
          )}
          <ul aria-label="Consent per channel" className="m-0 grid list-none gap-4 p-0">
            {consent.data.channels.map((item) => (
              <ChannelState key={item.channel} item={item} zone={zone} />
            ))}
          </ul>
          <History consent={consent.data} zone={zone} />
        </>
      )}
      {changing && consent.data && (
        <ConsentDialog
          workspaceId={workspaceId}
          type={type}
          id={id}
          consent={consent.data}
          onClose={() => setChanging(false)}
          onSaved={() => {
            setChanging(false);
            setToast("Consent saved.");
          }}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}

function ChannelState({ item: { channel, status, source, changedBy, changedAt }, zone }: { item: ChannelConsent; zone: string }) {
  return (
    <li className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-ink">
        <span>{consentChannelLabel[channel]}</span>
        <Badge tone={consentStatusTone[status]}>{consentStatusLabel[status]}</Badge>
      </div>
      <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">
        {source && changedAt ? `${consentOrigin({ source, changedBy })} · ${formatInZone(changedAt, zone)}` : "Nobody recorded an answer yet."}
      </p>
    </li>
  );
}

function History({ consent: { history, hasOlder }, zone }: { consent: PersonConsent; zone: string }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (history.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-3 border-t border-border-subtle pt-3">
      <div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          onClick={() => setOpen(!open)}
          className="cursor-pointer border-0 bg-transparent p-0 font-sans text-meta font-medium text-action hover:underline max-md:py-2"
        >
          {open ? "Hide history" : "Show history"}
        </button>
      </div>
      {open && (
        <div id={listId} className="grid min-w-0 gap-3">
          <ol aria-label="Consent history, newest first" className="m-0 grid list-none gap-3 p-0">
            {history.map((entry) => (
              <li key={entry.id} className="grid min-w-0 gap-0.5 text-sm text-ink">
                <span>
                  {consentChannelLabel[entry.channel]}: {consentStatusLabel[entry.status]}
                </span>
                <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
                  {consentOrigin(entry)} · {formatInZone(entry.changedAt, zone)}
                </span>
              </li>
            ))}
          </ol>
          {hasOlder && <p className="m-0 text-xs text-ink-muted">Only the latest {history.length} changes are shown. Older ones are kept.</p>}
        </div>
      )}
    </div>
  );
}

const fieldOf = (channel: ChannelConsent["channel"]) => `consent-${channel.toLowerCase()}`;

function ConsentDialog({
  workspaceId,
  type,
  id,
  consent,
  onClose,
  onSaved,
}: {
  workspaceId: string;
  type: ConsentPersonType;
  id: string;
  consent: PersonConsent;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<ConsentDraft>({});
  const save = useSetConsent(workspaceId, type, id);
  const submit = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const focusOn = useKeepFocus(
    save.isPending,
    useCallback(() => (submit.current?.disabled ? cancel.current : submit.current), []),
  );
  const body = consentBody(draft, consent.channels);
  const refusal = save.error instanceof ApiFailure ? refusals[save.error.code] : undefined;
  return (
    <Dialog open onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent title="Change consent" description="Record what this person told you. Every change is kept with who made it and when." unsaved={body !== null && !save.isPending}>
        <form
          noValidate
          aria-label="Change consent"
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!body) return onClose();
            save.mutate(body, {
              onSuccess: onSaved,
              // What they chose was an answer to a state that is no longer there, so they choose again.
              onError: (error) => {
                if (!(error instanceof ApiFailure && error.code === "VERSION_CONFLICT")) return;
                setDraft({});
                const [first] = body.changes;
                if (first) focusOn(fieldOf(first.channel));
              },
            });
          }}
        >
          {save.error && <ErrorState tone={refusal ? "warning" : "danger"} message={refusal ?? failureMessage(save.error)} requestId={failureReference(save.error)} />}
          <div className="grid gap-4 md:grid-cols-2">
            {consent.channels.map((item) => (
              <SelectField
                key={item.channel}
                id={fieldOf(item.channel)}
                label={consentChannelLabel[item.channel]}
                value={draft[item.channel]?.status ?? item.status}
                options={statuses}
                disabled={save.isPending}
                onValueChange={(status) => setDraft((before) => chooseConsent(before, item, status as ChannelConsent["status"]))}
              />
            ))}
          </div>
          <DialogFooter>
            <DialogClose asChild>
              <Button ref={cancel} disabled={save.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <Button ref={submit} type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
