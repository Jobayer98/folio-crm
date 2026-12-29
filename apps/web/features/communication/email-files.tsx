"use client";
import { maxEmailAttachments } from "@folio/contracts/communication";
import { Download, FileText, FolderOpen, Image as ImageIcon, Paperclip, RotateCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState } from "../../components/shared/error-state";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { FileInput, FilePicker, type FileSource, type PickedFile, UploadRow, fileFailure, fileKind, fileSize, useSafeDrops, useUploads } from "../files/public";
import { useMembership } from "../tenancy/public";
import { communicationApi, type EmailAttachment } from "./api";
import { attachmentFailure, attachmentNote, attachmentStatus } from "./labels";
import { useConversationCommand, useDrafts, useQuoteDocuments } from "./queries";

const isPicture = (name: string) => /image/.test(fileKind(name));

/**
 * The files of an email that is being written. `problem` is why it can't be sent with them yet, null when it can: they
 * are uploaded, checked and within what the chosen mailbox sends. `first` is a stored file the email starts with.
 */
export function useEmailFiles(workspaceId: string, maxBytes: number, first?: StartingFile) {
  const [added, setAdded] = useState<EmailAttachment[]>([]);
  const drafts = useDrafts(workspaceId, added);
  const send = useCallback((file: File, _key: string, signal: AbortSignal, onProgress: (sent: number, total: number) => void) => communicationApi.uploadAttachment(workspaceId, file, signal, onProgress), [workspaceId]);
  const add = useCallback(async (draft: EmailAttachment) => setAdded((all) => [...all, draft]), []);
  const uploading = useUploads({ send, maxBytes, onAttached: add });
  const [start, setStart] = useState<{ file: StartingFile; error: unknown } | null>(first ? { file: first, error: null } : null);
  const begin = useCallback(
    async (file: StartingFile) => {
      setStart({ file, error: null });
      try {
        await add(await communicationApi.copyToAttachment(workspaceId, file.id));
        setStart(null);
      } catch (error) {
        setStart({ file, error });
      }
    },
    [add, workspaceId],
  );
  // Once per email, also when React mounts the form twice in development.
  const begun = useRef(false);
  useEffect(() => {
    if (!first || begun.current) return;
    begun.current = true;
    void begin(first);
  }, [first, begin]);
  const bytes = drafts.reduce((sum, draft) => sum + draft.size, 0);
  const count = drafts.length + uploading.uploads.filter((upload) => upload.state !== "failed").length;
  const problem = start
    ? start.error
      ? `${start.file.name} was not attached. Try it again or go on without it.`
      : `Wait until ${start.file.name} is attached.`
    : uploading.uploads.some((upload) => upload.state === "failed")
    ? "A file was not attached. Try it again or dismiss it."
    : uploading.uploads.length > 0
      ? "Wait until every file is uploaded."
      : drafts.some((draft) => draft.status !== "CHECKING" && draft.status !== "READY")
        ? "Remove the files that can’t be sent."
        : count > maxEmailAttachments
          ? `Attach at most ${maxEmailAttachments} files.`
          : bytes > maxBytes
            ? maxBytes > 0
              ? `The files are ${fileSize(bytes)}. This mailbox can send up to ${fileSize(maxBytes)} in one email.`
              : "This mailbox can’t send files. Remove them or choose another mailbox."
            : drafts.some((draft) => draft.status === "CHECKING")
              ? "Wait until every file is checked for malware. This takes a few seconds."
              : null;
  return {
    drafts,
    bytes,
    maxBytes,
    uploading,
    /** The file the email starts with, until it is attached. */
    start,
    retryStart: () => start && void begin(start.file),
    skipStart: () => setStart(null),
    problem,
    /** Copies a file of a record into the email. */
    copy: async (fileId: string) => void (await add(await communicationApi.copyToAttachment(workspaceId, fileId))),
    /** It goes from the email at once; when the server can't be told, its own clean-up removes the file. */
    remove: (draft: EmailAttachment) => {
      setAdded((all) => all.filter((one) => one.id !== draft.id));
      void communicationApi.deleteAttachment(workspaceId, draft.id).catch(() => undefined);
    },
    /** They belong to the email that was sent. */
    clear: () => setAdded([]),
  };
}
type EmailFiles = ReturnType<typeof useEmailFiles>;
export type StartingFile = Pick<PickedFile, "id" | "name">;

const quotesBy = { deals: "dealId", contacts: "contactId", companies: "companyId", leads: null } as const;

/** Attaching files to an email that is being written, from the computer or from the records it is about. */
export function AttachFiles({ id, workspaceId, files, sources, disabled, error, onChange }: { id: string; workspaceId: string; files: EmailFiles; sources: readonly FileSource[]; disabled: boolean; error?: string | undefined; onChange: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = useState(false);
  const { drafts, uploading, start, bytes, maxBytes } = files;
  const membership = useMembership(workspaceId);
  const quoted = sources.flatMap(({ type, id: recordId }) => (quotesBy[type] ? [{ by: quotesBy[type], id: recordId }] : []));
  const readsQuotes = quoted.length > 0 && Boolean(membership.data?.permissions.includes("deals.read") && membership.data.modules.includes("sales_operations"));
  const quotes = useQuoteDocuments(workspaceId, quoted, picking && readsQuotes);
  const add = (chosen: File[]) => {
    if (chosen.length === 0) return;
    onChange();
    uploading.add(chosen);
  };
  useSafeDrops();
  const news = useDraftNews(drafts);
  // Without a scanner no mailbox takes files, and there is nothing to explain to someone writing an email.
  if (maxBytes === 0 && drafts.length === 0 && uploading.uploads.length === 0 && !start) return null;
  return (
    <fieldset
      className="m-0 grid min-w-0 gap-2 border-0 p-0"
      aria-describedby={error ? `${id}-files-error` : `${id}-files-rule`}
      onDrop={(event) => {
        if (!disabled && maxBytes > 0) add([...event.dataTransfer.files]);
      }}
    >
      <legend className="sr-only">Attachments</legend>
      {start && !start.error && (
        <p role="status" className="m-0 flex items-center gap-3 rounded-control border border-border-subtle bg-surface-subtle px-3 py-2 text-sm text-ink-muted">
          <Spinner className="size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">Attaching {start.file.name}…</span>
        </p>
      )}
      {start && Boolean(start.error) && (
        <StartFailure
          file={start.file}
          error={start.error}
          disabled={disabled}
          onRetry={files.retryStart}
          onSkip={() => {
            files.skipStart();
            onChange();
            button.current?.focus();
          }}
        />
      )}
      {drafts.length > 0 && (
        <ul aria-label="Attached files" className="m-0 grid list-none gap-2 p-0">
          {drafts.map((draft) => {
            const status = draft.status === "FAILED" ? { label: "Check failed", tone: "warning" as const } : attachmentStatus[draft.status];
            const Icon = isPicture(draft.name) ? ImageIcon : FileText;
            return (
              <li key={draft.id} className="flex items-start gap-3 rounded-control border border-border-subtle bg-surface-subtle px-3 py-2 text-sm">
                <Icon className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="font-medium text-ink [overflow-wrap:anywhere]">{draft.name}</span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
                    {fileKind(draft.name)}, {fileSize(draft.size)}
                    {status && <Badge tone={status.tone}>{status.label}</Badge>}
                  </span>
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-1 -mr-1.5 size-8 shrink-0"
                  disabled={disabled}
                  aria-label={`Remove ${draft.name}`}
                  onClick={() => {
                    files.remove(draft);
                    onChange();
                    // The row goes with its button.
                    button.current?.focus();
                  }}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {uploading.uploads.length > 0 && (
        <ul aria-label="Uploads" className="m-0 grid list-none gap-2 p-0">
          {uploading.uploads.map((upload) => (
            <UploadRow
              key={upload.id}
              upload={upload}
              onRetry={() => uploading.retry(upload)}
              onRemove={() => {
                if (upload.state === "failed") uploading.dismiss(upload);
                else uploading.cancel(upload);
                onChange();
                button.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button ref={button} id={`${id}-attachmentIds`} size="sm" disabled={disabled || maxBytes === 0} onClick={() => input.current?.click()}>
          <Paperclip aria-hidden="true" />
          Attach files
        </Button>
        {sources.length > 0 && (
          <Button size="sm" variant="ghost" disabled={disabled || maxBytes === 0} onClick={() => setPicking(true)}>
            <FolderOpen aria-hidden="true" />
            From Folio
          </Button>
        )}
        <span id={`${id}-files-rule`} className="text-meta text-ink-muted tabular-nums">
          {drafts.length > 0 ? `${fileSize(bytes)} of ${fileSize(maxBytes)}` : `Up to ${fileSize(maxBytes)} in all`}
        </span>
      </div>
      <FileInput input={input} onFiles={add} />
      {error && (
        <p id={`${id}-files-error`} role="alert" className="m-0 text-meta text-danger">
          {error}
        </p>
      )}
      <p role="status" className="sr-only">
        {news}
      </p>
      {picking && (
        <FilePicker
          workspaceId={workspaceId}
          sources={sources}
          // Most records have no quote, so the group shows only when there is something in it to say.
          groups={readsQuotes && (quotes.error || quotes.data?.length) ? [{ label: "Quotes", files: quotes.data?.map((quote) => ({ id: quote.fileId, name: quote.name, size: quote.size, detail: quote.dealTitle })), error: quotes.error, onRetry: quotes.refetch }] : []}
          onClose={() => setPicking(false)}
          onChoose={async (file) => {
            await files.copy(file.id);
            onChange();
          }}
        />
      )}
    </fieldset>
  );
}

/** The email's first file was refused: try again, or write the email without it. */
function StartFailure({ file, error, disabled, onRetry, onSkip }: { file: StartingFile; error: unknown; disabled: boolean; onRetry: () => void; onSkip: () => void }) {
  const failure = fileFailure(error);
  return (
    <div className="grid gap-2">
      <ErrorState tone={failure.tone} message={`${file.name} was not attached. ${failure.message}`} requestId={failure.requestId} />
      <div className="flex flex-wrap gap-2">
        {failure.retryable && (
          <Button size="sm" disabled={disabled} onClick={onRetry}>
            Try again
          </Button>
        )}
        <Button size="sm" variant="ghost" disabled={disabled} onClick={onSkip}>
          Go on without it
        </Button>
      </div>
    </div>
  );
}

/** Says, for a screen reader, how the check of a file ended. */
function useDraftNews(drafts: readonly EmailAttachment[]) {
  const [news, setNews] = useState("");
  const checking = useRef(new Set<string>());
  useEffect(() => {
    const ended = drafts.filter((draft) => draft.status !== "CHECKING" && checking.current.has(draft.id));
    checking.current = new Set(drafts.filter((draft) => draft.status === "CHECKING").map((draft) => draft.id));
    if (ended.length > 0) setNews(ended.map((draft) => `${draft.name}: ${attachmentStatus[draft.status]?.label ?? "Ready to send"}.`).join(" "));
  }, [drafts]);
  return news;
}

/** The files of an email in its thread: downloaded once they are checked, and otherwise why they can't be. */
export function MessageFiles({ workspaceId, files, onDone }: { workspaceId: string; files: readonly EmailAttachment[]; onDone: (message: string) => void }) {
  if (files.length === 0) return null;
  return (
    <ul aria-label="Attachments" className="m-0 grid list-none gap-2 border-t border-border-subtle p-0 pt-3 md:grid-cols-2">
      {files.map((file) => (
        <MessageFile key={file.id} workspaceId={workspaceId} file={file} onDone={onDone} />
      ))}
    </ul>
  );
}

function MessageFile({ workspaceId, file, onDone }: { workspaceId: string; file: EmailAttachment; onDone: (message: string) => void }) {
  const [deleting, setDeleting] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const retry = useConversationCommand(workspaceId, () => communicationApi.retryAttachment(workspaceId, file.id));
  const remove = useConversationCommand(workspaceId, () => communicationApi.deleteAttachment(workspaceId, file.id));
  const status = attachmentStatus[file.status];
  const note = attachmentNote[file.status];
  const failure = retry.error ? attachmentFailure(retry.error) : null;
  const Icon = isPicture(file.name) ? ImageIcon : FileText;
  return (
    <li ref={row} tabIndex={-1} className="grid min-w-0 content-start gap-2 rounded-control border border-border-subtle bg-surface-subtle px-3 py-2 text-sm">
      <div className="flex min-w-0 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
        <span className="grid min-w-0 flex-1 gap-0.5">
          {file.fileId ? (
            <a href={communicationApi.fileHref(workspaceId, file.fileId)} download={file.name} className="record-link [overflow-wrap:anywhere]">
              {file.name}
              <Download className="ml-1.5 inline size-3.5 align-[-0.125em] text-ink-subtle" aria-hidden="true" />
            </a>
          ) : (
            <span className="font-medium text-ink [overflow-wrap:anywhere]">{file.name}</span>
          )}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-meta text-ink-muted">
            {file.size > 0 && fileSize(file.size)}
            {status && <Badge tone={status.tone}>{status.label}</Badge>}
          </span>
        </span>
        {file.canDelete && (
          <Button variant="ghost" size="icon" className="-my-1 -mr-1.5 size-8 shrink-0" aria-label={`Delete ${file.name}`} onClick={() => setDeleting(true)}>
            <Trash2 aria-hidden="true" />
          </Button>
        )}
      </div>
      {note && <p className="m-0 pl-6.5 text-meta text-ink-muted">{note}</p>}
      {file.canRetry && (
        <div className="pl-6.5">
          <Button size="sm" pending={retry.isPending} pendingLabel="Asking…" onClick={() => retry.mutate(undefined)} aria-label={`Fetch again: ${file.name}`}>
            <RotateCw aria-hidden="true" />
            Fetch again
          </Button>
        </div>
      )}
      {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
      {deleting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setDeleting(false)}
          title="Delete this file from Folio?"
          description={
            <>
              <strong className="font-medium text-ink [overflow-wrap:anywhere]">{file.name}</strong> can no longer be downloaded by anyone here. Its name stays in the email, and the mailbox keeps its own copy. This can’t be undone.
            </>
          }
          confirmLabel="Delete file"
          pendingLabel="Deleting…"
          pending={remove.isPending}
          error={remove.error ? fileFailure(remove.error) : null}
          onConfirm={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                setDeleting(false);
                onDone(`${file.name} was deleted.`);
              },
            })
          }
          returnFocusTo={row}
        />
      )}
    </li>
  );
}
