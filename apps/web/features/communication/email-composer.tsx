"use client";
import { sendNewEmailInput, sendReplyInput } from "@folio/contracts/communication";
import { type FormEvent, type ReactNode, useCallback, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { TextSkeleton } from "../../components/shared/skeletons";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { useFocusRefused, useKeepFocus } from "../../lib/focus";
import type { FileSource } from "../files/public";
import { ApiFailure, failureMessage, failureReference, failureScope } from "../tenancy/public";
import { type ConversationDetail, communicationApi, type LinkedRecordType, type QueuedEmail, type SendingAccount } from "./api";
import { AttachFiles, type StartingFile, useEmailFiles } from "./email-files";
import { useConversationCommand, useSendingAccounts, useTemplates } from "./queries";

type LinkedRecord = { recordType: LinkedRecordType; recordId: string };
/** The records whose fields fill a template. */
type MergeRecords = { contactId?: string; leadId?: string; companyId?: string };

/** What a person typed as recipients: addresses separated by commas, semicolons, spaces or new lines. */
const addressesIn = (text: string) => text.split(/[\s,;]+/u).filter(Boolean);
const accountLabel = (account: SendingAccount) => `${account.address} (${account.kind === "PERSONAL" ? "my mailbox" : account.displayName || "shared"})`;

/** From top to bottom, as a refused email sends the keyboard to the first of them. */
const fieldOrder = ["fromAccountId", "to", "cc", "subject", "body", "attachmentIds"] as const;
type Errors = Partial<Record<(typeof fieldOrder)[number], string>>;
/** The first message of each field; a list's error, such as `to.1`, belongs to the whole field. */
const errorsOf = (issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>) => {
  const errors: Errors = {};
  for (const issue of issues) errors[String(issue.path[0]) as keyof Errors] ??= issue.message;
  return errors;
};

/**
 * One key per email as it is written: sending the same text again after a lost answer sends one email, and any change
 * makes it another email.
 */
function useEmailKey() {
  const last = useRef({ content: "", key: "" });
  return (content: string) => {
    if (last.current.content !== content) last.current = { content, key: crypto.randomUUID() };
    return last.current.key;
  };
}

/** The fields of an email: From, To, Cc, the subject of a new one, a template to insert, and the text (BR-COM-008, 010). */
function EmailForm({
  workspaceId,
  conversationId,
  accounts,
  from,
  to: firstTo,
  records,
  record,
  sources,
  attach,
  subject: firstSubject = "",
  onSent,
  cancel,
  onDirty,
}: {
  workspaceId: string;
  /** Absent for an email that starts a conversation. */
  conversationId?: string;
  accounts: readonly SendingAccount[];
  from: string;
  to: string;
  records: MergeRecords;
  /** What a new conversation is about: it is linked to this record. */
  record?: LinkedRecord | undefined;
  /** Records whose files can be attached. */
  sources: readonly FileSource[];
  /** A stored file the email starts with. */
  attach?: StartingFile | undefined;
  subject?: string | undefined;
  onSent: (sent: QueuedEmail) => void;
  cancel?: ReactNode;
  onDirty?: (dirty: boolean) => void;
}) {
  const id = conversationId ? "reply" : "new-email";
  const [fromAccountId, setFrom] = useState(from);
  const [to, setTo] = useState(firstTo);
  const [cc, setCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState(firstSubject);
  const [body, setBody] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [missing, setMissing] = useState<string[]>([]);
  const keyFor = useEmailKey();
  const [tried, setTried] = useState(false);
  const templates = useTemplates(workspaceId, true);
  const files = useEmailFiles(workspaceId, accounts.find((account) => account.id === fromAccountId)?.maxAttachmentBytes ?? 0, attach);
  const send = useConversationCommand(workspaceId, ({ input, key }: { input: Parameters<typeof communicationApi.startEmail>[1]; key: string }) => {
    if (!conversationId) return communicationApi.startEmail(workspaceId, input, key);
    const { subject: _continued, recordType: _type, recordId: _id, ...reply } = input;
    return communicationApi.reply(workspaceId, conversationId, reply, key);
  });
  const fill = useConversationCommand(workspaceId, (templateId: string) => communicationApi.renderTemplate(workspaceId, templateId, records));
  const busy = send.isPending || fill.isPending;
  // The option that was chosen is gone when a template could not be read: back to the list it was in.
  const focusAfter = useKeepFocus(
    busy,
    useCallback(() => document.getElementById(`${id}-template`), [id]),
  );
  const focusRefused = useFocusRefused(busy, () => {
    const first = fieldOrder.find((field) => errors[field] || (field === "attachmentIds" && tried && files.problem));
    return first ? document.getElementById(`${id}-${first === "fromAccountId" ? "from" : first}`) : null;
  });
  const changed = (field: keyof Errors, set: (value: string) => void) => (value: string) => {
    set(value);
    setErrors(({ [field]: _stale, ...rest }) => rest);
    onDirty?.(true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const people = addressesIn(cc);
    const attachmentIds = files.drafts.map((draft) => draft.id);
    const input = { fromAccountId, to: addressesIn(to), ...(people.length ? { cc: people } : {}), body, ...(attachmentIds.length ? { attachmentIds } : {}), ...(conversationId ? {} : { subject, ...record }) };
    const parsed = conversationId ? sendReplyInput.safeParse(input) : sendNewEmailInput.safeParse(input);
    if (!parsed.success || files.problem) {
      const found = errorsOf(parsed.error?.issues ?? []);
      setTried(true);
      setErrors(found);
      if (found.cc) setShowCc(true);
      focusRefused();
      return;
    }
    const checked = { subject: "", ...parsed.data };
    send.mutate(
      { input: checked, key: keyFor(JSON.stringify(checked)) },
      {
        onSuccess: (sent) => {
          setBody("");
          setCc("");
          setShowCc(false);
          setSubject("");
          setMissing([]);
          setTried(false);
          files.clear();
          onDirty?.(false);
          onSent(sent);
        },
        onError: (error) => {
          if (!(error instanceof ApiFailure)) return;
          const found = errorsOf(Object.entries(error.details).map(([path, message]) => ({ path: [path.split(".")[0] ?? path], message })));
          setErrors(found);
          if (fieldOrder.some((field) => found[field])) focusRefused();
        },
      },
    );
  };
  const unplaced = send.error && !(send.error instanceof ApiFailure && Object.keys(send.error.details).length > 0);
  return (
    <form noValidate onSubmit={submit} aria-label={conversationId ? "Reply" : "New email"} className="grid gap-4">
      {unplaced && <ErrorState message={failureMessage(send.error)} requestId={failureReference(send.error)} />}
      <SelectField
        id={`${id}-from`}
        label="From"
        required
        value={fromAccountId}
        onValueChange={changed("fromAccountId", setFrom)}
        options={accounts.map((account) => ({ value: account.id, label: accountLabel(account) }))}
        disabled={busy}
        error={errors.fromAccountId}
      />
      <FormField
        id={`${id}-to`}
        label="To"
        required
        value={to}
        autoComplete="off"
        disabled={busy}
        onChange={(event) => changed("to", setTo)(event.target.value)}
        hint="Separate several addresses with commas."
        error={errors.to}
        labelAction={
          showCc ? undefined : (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setShowCc(true)}>
              Add Cc
            </Button>
          )
        }
      />
      {showCc && (
        <FormField id={`${id}-cc`} label="Cc" autoFocus value={cc} autoComplete="off" disabled={busy} onChange={(event) => changed("cc", setCc)(event.target.value)} error={errors.cc} />
      )}
      {!conversationId && (
        <FormField id={`${id}-subject`} label="Subject" required value={subject} maxLength={400} disabled={busy} onChange={(event) => changed("subject", setSubject)(event.target.value)} error={errors.subject} />
      )}
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label htmlFor={`${id}-body`} className="label-required text-meta font-medium text-ink">
            Message
          </label>
          {templates.data && templates.data.length > 0 && (
            <SelectField
              id={`${id}-template`}
              label="Insert template"
              hideLabel
              className="h-8 w-52 max-w-full text-sm"
              value=""
              emptyLabel="Insert template"
              options={templates.data.map((template) => ({ value: template.id, label: template.name }))}
              disabled={busy}
              onValueChange={(templateId) => {
                if (!templateId) return;
                fill.mutate(templateId, {
                  onSuccess: (filled) => {
                    changed("body", setBody)(body.trim() ? `${body.trimEnd()}\n\n${filled.body}` : filled.body);
                    if (!conversationId && !subject.trim()) changed("subject", setSubject)(filled.subject);
                    setMissing(filled.missing);
                    focusAfter(`${id}-body`);
                  },
                });
              }}
            />
          )}
        </div>
        <Textarea
          id={`${id}-body`}
          rows={6}
          value={body}
          disabled={busy}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={errors.body ? `${id}-body-error` : undefined}
          onChange={(event) => changed("body", setBody)(event.target.value)}
        />
        {errors.body && (
          <p id={`${id}-body-error`} className="m-0 text-meta text-danger">
            {errors.body}
          </p>
        )}
      </div>
      {fill.error && <ErrorState message={failureMessage(fill.error)} requestId={failureReference(fill.error)} />}
      {missing.length > 0 && (
        <p role="status" className="m-0 rounded-control bg-warning-tint px-3 py-2 text-sm text-ink [overflow-wrap:anywhere]">
          The template left these fields empty: {missing.join(", ")}. Check the text before you send it.
        </p>
      )}
      <AttachFiles
        id={id}
        workspaceId={workspaceId}
        files={files}
        sources={sources}
        disabled={busy}
        // It says what still holds the email back, and goes by itself once nothing does.
        error={(tried && files.problem) || errors.attachmentIds}
        onChange={() => {
          setTried(false);
          setErrors(({ attachmentIds: _stale, ...rest }) => rest);
          onDirty?.(true);
        }}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {cancel}
        <Button type="submit" variant="primary" pending={send.isPending} pendingLabel="Sending…" disabled={fill.isPending}>
          Send
        </Button>
      </div>
    </form>
  );
}

/** Whom a reply goes to: the latest person who wrote, or whoever the latest email from Folio's side went to. */
function replyTo(conversation: ConversationDetail) {
  const emails = conversation.messages.filter((message) => message.visibility === "EXTERNAL");
  const inbound = emails.findLast((message) => message.direction === "INBOUND");
  return inbound?.from?.address ?? emails.findLast((message) => message.to.length > 0)?.to.join(", ") ?? "";
}

const filesOf = { CONTACT: "contacts", LEAD: "leads", COMPANY: "companies" } as const;
/** The records of a conversation that the reader can see, whose files a reply can carry. */
const sourcesOf = (conversation: ConversationDetail): FileSource[] => conversation.links.flatMap((link) => (link.name === null ? [] : { type: filesOf[link.recordType], id: link.recordId, label: link.name }));

/** The records a template takes its fields from: the first of each kind the reader can see. */
const recordsOf = (conversation: ConversationDetail): MergeRecords => {
  const first = (type: "CONTACT" | "LEAD" | "COMPANY") => conversation.links.find((link) => link.recordType === type && link.name !== null)?.recordId;
  const [contactId, leadId, companyId] = [first("CONTACT"), first("LEAD"), first("COMPANY")];
  return { ...(contactId ? { contactId } : {}), ...(leadId ? { leadId } : {}), ...(companyId ? { companyId } : {}) };
};

/**
 * Below a thread: a reply or an internal note, as two clearly separate forms, so a note can't be sent by mistake. What
 * is typed in one stays while the other shows. A member with no mailbox to send from only writes notes.
 */
export function Composer({
  workspaceId,
  conversation,
  canReply,
  note,
  onDone,
}: {
  workspaceId: string;
  conversation: ConversationDetail;
  canReply: boolean;
  note: ReactNode;
  onDone: (message: string) => void;
}) {
  const accounts = useSendingAccounts(workspaceId, canReply);
  const [chosen, setChosen] = useState<"reply" | "note" | null>(null);
  if (!canReply) return <div className="rounded-surface border border-border-subtle bg-surface p-4">{note}</div>;
  // Until the member chooses, whoever has nothing to send from starts with a note.
  const writing = chosen ?? (accounts.data?.length === 0 ? "note" : "reply");
  const from = accounts.data?.find((account) => account.id === conversation.account.id) ?? accounts.data?.[0];
  return (
    <section aria-label="Write" className="grid gap-4 rounded-surface border border-border-subtle bg-surface p-4">
      <fieldset className="segmented justify-self-start">
        <legend className="sr-only">What to write</legend>
        {(["reply", "note"] as const).map((option) => (
          <button key={option} type="button" className="segmented-item" aria-pressed={writing === option} onClick={() => setChosen(option)}>
            {option === "reply" ? "Reply" : "Internal note"}
          </button>
        ))}
      </fieldset>
      <div hidden={writing !== "reply"}>
        {failureScope(accounts) === "load" ? (
          <ErrorState message={failureMessage(accounts.error)} requestId={failureReference(accounts.error)} onRetry={() => void accounts.refetch()} />
        ) : !accounts.data ? (
          <div aria-busy="true" className="grid gap-3">
            <LoadingStatus label="Loading your mailboxes" />
            <TextSkeleton className="w-2/3" />
            <TextSkeleton className="w-full" />
          </div>
        ) : from ? (
          <EmailForm
            workspaceId={workspaceId}
            conversationId={conversation.id}
            accounts={accounts.data}
            from={from.id}
            to={replyTo(conversation)}
            records={recordsOf(conversation)}
            sources={sourcesOf(conversation)}
            onSent={() => onDone("Reply queued")}
          />
        ) : (
          <p className="m-0 text-sm text-ink-muted">You have no mailbox to send from. Connect your own under My mailbox, or ask an owner or admin to add you to this inbox.</p>
        )}
      </div>
      <div hidden={writing !== "note"}>{note}</div>
    </section>
  );
}

const mergeKey = { CONTACT: "contactId", LEAD: "leadId", COMPANY: "companyId" } as const;

/** An email that starts a conversation; from a record's page, to its address and linked to it. */
export function NewEmailDialog({
  workspaceId,
  accounts,
  to = "",
  record,
  sources = [],
  attach,
  subject,
  onClose,
  onSent,
}: {
  workspaceId: string;
  accounts: readonly SendingAccount[];
  to?: string;
  record?: LinkedRecord;
  sources?: readonly FileSource[];
  /** A stored file the email starts with, such as a quote's PDF. */
  attach?: StartingFile;
  subject?: string;
  onClose: () => void;
  onSent: (sent: QueuedEmail) => void;
}) {
  const [dirty, setDirty] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent title="New email" description="Fields marked * are required." unsaved={dirty} className="w-[min(40rem,calc(100vw-2rem))]">
        <EmailForm
          workspaceId={workspaceId}
          accounts={accounts}
          from={accounts[0]?.id ?? ""}
          to={to}
          record={record}
          sources={sources}
          attach={attach}
          subject={subject}
          records={record ? { [mergeKey[record.recordType]]: record.recordId } : {}}
          onDirty={setDirty}
          onSent={onSent}
          cancel={
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
          }
        />
      </DialogContent>
    </Dialog>
  );
}
