"use client";
import { useId, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { failureMessage, failureReference, failureScope } from "../tenancy/public";
import type { RecordRef, StoredFile } from "./api";
import { fileFailure, fileKind, fileSize, fileStatus } from "./labels";
import { useRecordFiles } from "./queries";

/** A record whose files can be chosen, and how the reader knows it, such as "Mei Tanaka" or "This deal". */
export interface FileSource extends RecordRef {
  label: string;
}

/**
 * Chooses among the clean files of some records. `onChoose` takes them one after another and the dialog stays until all
 * are taken: when one is refused, it says which, and only those not taken yet stay chosen.
 */
export function FilePicker({ workspaceId, sources, onChoose, onClose }: { workspaceId: string; sources: readonly FileSource[]; onChoose: (file: StoredFile) => Promise<void>; onClose: () => void }) {
  const [chosen, setChosen] = useState<StoredFile[]>([]);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ message: string; requestId?: string | undefined; tone: "warning" | "danger" } | null>(null);
  const attach = async () => {
    setPending(true);
    setProblem(null);
    for (const file of chosen) {
      try {
        await onChoose(file);
        setChosen((all) => all.filter((one) => one.id !== file.id));
      } catch (error) {
        const failure = fileFailure(error);
        setProblem({ ...failure, message: `${file.name} was not attached. ${failure.message}` });
        setPending(false);
        return;
      }
    }
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent title="Attach files from Folio" description="The email gets a copy, so it keeps what you send now even if the file changes later.">
        {problem && <ErrorState tone={problem.tone} message={problem.message} requestId={problem.requestId} />}
        <div className="grid gap-5">
          {sources.map((source) => (
            <SourceFiles
              key={`${source.type}/${source.id}`}
              workspaceId={workspaceId}
              source={source}
              chosen={chosen}
              disabled={pending}
              onToggle={(file, on) => setChosen((all) => (on ? [...all, file] : all.filter((one) => one.id !== file.id)))}
            />
          ))}
        </div>
        <DialogFooter>
          <DialogClose asChild>
            <Button disabled={pending}>Cancel</Button>
          </DialogClose>
          <Button variant="primary" disabled={chosen.length === 0} pending={pending} pendingLabel="Attaching…" onClick={() => void attach()}>
            {chosen.length > 1 ? `Attach ${chosen.length} files` : "Attach file"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SourceFiles({ workspaceId, source, chosen, disabled, onToggle }: { workspaceId: string; source: FileSource; chosen: readonly StoredFile[]; disabled: boolean; onToggle: (file: StoredFile, on: boolean) => void }) {
  const id = useId();
  const files = useRecordFiles(workspaceId, source);
  const rows = files.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2">
      <h3 id={id} className="m-0 text-meta font-medium text-ink-muted [overflow-wrap:anywhere]">
        {source.label}
      </h3>
      {failureScope(files) === "load" ? (
        <ErrorState message={failureMessage(files.error)} requestId={failureReference(files.error)} onRetry={() => void files.refetch()} />
      ) : !files.data ? (
        <div aria-busy="true" className="grid gap-3">
          <LoadingStatus label={`Loading files of ${source.label}`} />
          {times(2).map((row) => (
            <TextSkeleton key={row} className="w-2/3" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">No files here yet.</p>
      ) : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {rows.map((file) => {
            const ready = file.scanStatus === "CLEAN";
            return (
              <li key={file.id}>
                <label htmlFor={`${id}-${file.id}`} className="flex cursor-pointer items-start gap-3 rounded-control px-2 py-2 text-sm hover:bg-surface-subtle has-disabled:cursor-default has-disabled:hover:bg-transparent">
                  <Checkbox
                    id={`${id}-${file.id}`}
                    className="mt-0.5"
                    checked={chosen.some((one) => one.id === file.id)}
                    disabled={disabled || !ready}
                    onCheckedChange={(on) => onToggle(file, on === true)}
                  />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="font-medium text-ink [overflow-wrap:anywhere]">{file.name}</span>
                    <span className="text-meta text-ink-muted">
                      {fileKind(file.name)}, {fileSize(file.size)}
                    </span>
                  </span>
                  {!ready && <Badge tone={fileStatus[file.scanStatus].tone}>{fileStatus[file.scanStatus].label}</Badge>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {files.hasNextPage && (
        <div>
          <Button size="sm" disabled={disabled} pending={files.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void files.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
    </section>
  );
}
