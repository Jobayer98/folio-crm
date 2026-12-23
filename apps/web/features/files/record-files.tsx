"use client";
import type { FileParentPath } from "@folio/contracts/files";
import { Download, Ellipsis, FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import { useParams } from "next/navigation";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { BadgeSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { cn } from "../../lib/cn";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { filesApi, type FilePage, type RecordRef, type StoredFile } from "./api";
import { DeleteFileDialog, RenameFileDialog } from "./dialogs";
import { accepted, fileFailure, fileKind, fileSize, fileStatus } from "./labels";
import { useFileCommand, useRecordFiles, useRefreshFiles } from "./queries";
import { type Upload, useUploads } from "./uploads";

const records: Record<string, { type: FileParentPath; name: string }> = {
  leadId: { type: "leads", name: "lead" },
  contactId: { type: "contacts", name: "contact" },
  companyId: { type: "companies", name: "company" },
  dealId: { type: "deals", name: "deal" },
};

/** The files of the record whose page this is: attach, download once checked, rename and delete. */
export function RecordFiles() {
  const workspaceId = useWorkspaceId();
  const params = useParams<Record<string, string>>();
  const key = Object.keys(records).find((name) => params[name]) ?? "contactId";
  const { type, name } = records[key] ?? { type: "contacts" as const, name: "contact" };
  const id = params[key] ?? "";
  const record = useMemo((): RecordRef => ({ type, id }), [type, id]);
  const settings = useWorkspaceSettings(workspaceId);
  const files = useRecordFiles(workspaceId, record);
  const heading = useRef<HTMLHeadingElement>(null);
  const zone = settings.data?.timezone;
  const [first] = files.data?.pages ?? [];
  return (
    <section aria-labelledby="record-files-title" className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-5">
      <h2 ref={heading} tabIndex={-1} id="record-files-title" className="m-0 flex min-h-8 items-center text-base font-semibold text-ink">
        Files
      </h2>
      {failureScope(files) === "load" ? (
        <ErrorState message={failureMessage(files.error)} requestId={failureReference(files.error)} onRetry={() => void files.refetch()} />
      ) : !first || !zone ? (
        <FilesSkeleton />
      ) : (
        <>
          {failureScope(files) === "refresh" && <RefreshFailure requestId={failureReference(files.error)} onRetry={() => void files.refetch()} />}
          <FileList workspaceId={workspaceId} record={record} recordName={name} rule={first.upload} files={files.data?.pages.flatMap((page) => page.data) ?? []} zone={zone} heading={heading} />
          {files.hasNextPage && (
            <div>
              <Button size="sm" pending={files.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void files.fetchNextPage()}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

interface ListProps {
  workspaceId: string;
  record: RecordRef;
  recordName: string;
  rule: FilePage["upload"];
  files: StoredFile[];
  zone: string;
  heading: RefObject<HTMLHeadingElement | null>;
}

function FileList({ workspaceId, record, recordName, rule, files, zone, heading }: ListProps) {
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const [target, setTarget] = useState<{ file: StoredFile; action: "rename" | "delete" } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const refresh = useRefreshFiles(workspaceId);
  const { uploads, add, retry, cancel, dismiss } = useUploads({ workspaceId, record, maxBytes: rule.maxBytes, onAttached: refresh });
  const close = useCallback(() => setTarget(null), []);
  const news = useCheckNews(files);
  const dialog = target && { workspaceId, file: target.file, onClose: close, onDone: setToast, returnFocusTo: opener };

  return (
    <>
      {rule.allowed ? (
        <DropZone maxBytes={rule.maxBytes} onFiles={add} />
      ) : (
        !rule.offered && <p className="m-0 text-sm text-ink-muted">Files can’t be attached yet: this server has no malware scanner set up.</p>
      )}
      {uploads.length > 0 && (
        <ul aria-label="Uploads" className="m-0 grid list-none gap-2 p-0">
          {uploads.map((upload) => (
            <UploadRow
              key={upload.id}
              upload={upload}
              onRetry={() => retry(upload)}
              onRemove={() => {
                if (upload.state === "failed") dismiss(upload);
                else cancel(upload);
                // The row goes with its button.
                heading.current?.focus();
              }}
            />
          ))}
        </ul>
      )}
      {files.length === 0 ? (
        <p className="m-0 flex items-start gap-2 text-sm text-ink-muted">
          <Paperclip className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
          {rule.allowed ? `No files on this ${recordName} yet. Attach a proposal, a contract or photos so the team finds them here.` : `No files on this ${recordName}.`}
        </p>
      ) : (
        <ul aria-label="Files" className="m-0 grid min-w-0 list-none p-0">
          {files.map((file) => (
            <FileRow
              key={file.id}
              workspaceId={workspaceId}
              file={file}
              zone={zone}
              onAction={(action, from) => {
                opener.current = action === "delete" ? heading.current : from;
                setTarget({ file, action });
              }}
            />
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {news}
      </p>
      {target?.action === "rename" && dialog && <RenameFileDialog {...dialog} />}
      {target?.action === "delete" && dialog && <DeleteFileDialog {...dialog} />}
      <Toast message={toast} onDismiss={dismissToast} />
    </>
  );
}

/** Says, for a screen reader, how the check of a file ended while the list was open. */
function useCheckNews(files: StoredFile[]) {
  const [news, setNews] = useState("");
  const checking = useRef(new Set<string>());
  useEffect(() => {
    const ended = files.filter((file) => file.scanStatus !== "PENDING" && checking.current.has(file.id));
    checking.current = new Set(files.filter((file) => file.scanStatus === "PENDING").map((file) => file.id));
    if (ended.length > 0) setNews(ended.map((file) => `${file.name}: ${fileStatus[file.scanStatus].label}.`).join(" "));
  }, [files]);
  return news;
}

function DropZone({ maxBytes, onFiles }: { maxBytes: number; onFiles: (files: File[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  // A file dropped beside the zone would otherwise replace this page with the file.
  useEffect(() => {
    const keep = (event: DragEvent) => event.dataTransfer?.types.includes("Files") && event.preventDefault();
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);
  return (
    <fieldset
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        onFiles([...event.dataTransfer.files]);
      }}
      className={cn(
        "m-0 grid min-w-0 justify-items-center gap-2 rounded-control border border-dashed px-4 py-5 text-center transition-colors duration-(--motion-fast) motion-reduce:transition-none",
        over ? "border-action bg-action-tint" : "border-border",
      )}
    >
      <legend className="sr-only">Attach files</legend>
      <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-sm text-ink">
        <span className="hidden md:inline">Drop files here or</span>
        <Button size="sm" onClick={() => input.current?.click()} aria-describedby="record-files-rule">
          <Paperclip aria-hidden="true" />
          Attach file
        </Button>
      </span>
      <input
        ref={input}
        type="file"
        multiple
        accept={accepted}
        className="sr-only"
        // The visible button opens it; one tab stop, one name.
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          // The same file can be chosen again.
          event.target.value = "";
        }}
      />
      <p id="record-files-rule" className="m-0 max-w-prose text-meta text-ink-muted">
        PDF, images, text, CSV and Office files up to {fileSize(maxBytes)}. Each is checked for malware before anyone can download it.
      </p>
    </fieldset>
  );
}

function UploadRow({ upload, onRetry, onRemove }: { upload: Upload; onRetry: () => void; onRemove: () => void }) {
  const { file, state, sent, problem } = upload;
  const percent = Math.floor(sent * 100);
  const failed = state === "failed";
  const progress = state === "waiting" ? "Waiting…" : percent < 100 ? `Uploading, ${percent}%` : "Finishing…";
  return (
    <li className={cn("grid gap-2 rounded-control px-4 py-3 text-sm", failed ? "bg-danger-tint" : "bg-surface-subtle")}>
      <div className="flex items-start justify-between gap-3">
        <div className="grid min-w-0 gap-1" role={failed ? "alert" : undefined}>
          <span className="font-medium text-ink [overflow-wrap:anywhere]">{failed ? `${file.name} was not attached` : file.name}</span>
          <span className={failed ? "text-ink" : "text-ink-muted tabular-nums"}>{failed ? problem?.message : progress}</span>
          {problem?.requestId && <span className="text-xs text-ink-muted tabular-nums [overflow-wrap:anywhere]">Reference: {problem.requestId}</span>}
        </div>
        <Button variant="ghost" size="icon" className="size-8 shrink-0" onClick={onRemove} aria-label={failed ? `Dismiss ${file.name}` : `Cancel ${file.name}`}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {failed && problem?.retryable && (
        <div>
          <Button size="sm" onClick={onRetry} aria-label={`Try again: ${file.name}`}>
            Try again
          </Button>
        </div>
      )}
      {!failed && (
        <div role="progressbar" aria-label={`Upload of ${file.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-valuetext={progress} className="h-1.5 overflow-hidden rounded-full bg-surface-muted">
          <div className="h-full rounded-full bg-action" style={{ width: `${percent}%` }} />
        </div>
      )}
    </li>
  );
}

function FileRow({ workspaceId, file, zone, onAction }: { workspaceId: string; file: StoredFile; zone: string; onAction: (action: "rename" | "delete", from: HTMLElement | null) => void }) {
  const menu = useRef<HTMLButtonElement>(null);
  const checkAgain = useFileCommand(workspaceId, () => filesApi.checkAgain(workspaceId, file));
  const status = fileStatus[file.scanStatus];
  const failure = checkAgain.error ? fileFailure(checkAgain.error) : null;
  const Icon = file.type.startsWith("image/") ? ImageIcon : FileText;
  return (
    <li className="grid gap-2 border-t border-border-subtle py-3 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-ink-subtle" aria-hidden="true" />
        <div className="grid min-w-0 flex-1 gap-1 md:flex md:items-start md:justify-between md:gap-4">
          <span className="grid min-w-0 gap-0.5">
            {file.scanStatus === "CLEAN" ? (
              <a href={filesApi.href(workspaceId, file)} download={file.name} className="record-link [overflow-wrap:anywhere]">
                {file.name}
                <Download className="ml-1.5 inline size-3.5 align-[-0.125em] text-ink-subtle" aria-hidden="true" />
              </a>
            ) : (
              <span className="font-medium text-ink [overflow-wrap:anywhere]">{file.name}</span>
            )}
            <span className="text-meta text-ink-muted [overflow-wrap:anywhere]">
              {fileKind(file.name)}, {fileSize(file.size)}. {file.uploadedBy && `${file.uploadedBy.name ?? "Former member"}, `}
              <time dateTime={file.createdAt} className="whitespace-nowrap">
                {formatInZone(file.createdAt, zone)}
              </time>
            </span>
          </span>
          <Badge tone={status.tone} className="justify-self-start md:mt-0.5">
            {status.label}
          </Badge>
        </div>
        {(file.can.rename || file.can.delete) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={menu} variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Actions for ${file.name}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {file.can.rename && <DropdownMenuItem onSelect={() => onAction("rename", menu.current)}>Rename…</DropdownMenuItem>}
              {file.can.delete && (
                <DropdownMenuItem className="text-danger" onSelect={() => onAction("delete", menu.current)}>
                  Delete…
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {file.scanStatus === "INFECTED" && <p className="m-0 pl-7 text-sm text-ink-muted">The scanner found malware, so the content was deleted. Tell whoever sent it; this entry goes after 30 days.</p>}
      {file.scanStatus === "FAILED" && (
        <div className="flex flex-wrap items-center gap-3 pl-7">
          <p className="m-0 text-sm text-ink-muted">The malware check did not work, so nobody can download this file yet.</p>
          {file.can.rescan && (
            <Button size="sm" pending={checkAgain.isPending} pendingLabel="Starting…" onClick={() => checkAgain.mutate(undefined)} aria-label={`Check again: ${file.name}`}>
              Check again
            </Button>
          )}
        </div>
      )}
      {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
    </li>
  );
}

function FilesSkeleton() {
  return (
    <div aria-busy="true">
      <LoadingStatus label="Loading files" />
      <div aria-hidden="true" className="grid">
        {times(3).map((row) => (
          <div key={row} className="flex items-start justify-between gap-3 border-t border-border-subtle py-3 first:border-t-0 first:pt-0">
            <div className="grid flex-1 gap-2">
              <TextSkeleton className="w-1/2" />
              <TextSkeleton className="w-2/3" />
            </div>
            <BadgeSkeleton />
          </div>
        ))}
      </div>
    </div>
  );
}
