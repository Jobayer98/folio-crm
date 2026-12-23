"use client";
import { X } from "lucide-react";
import { type RefObject, useEffect } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { accepted } from "./labels";
import type { Upload } from "./uploads";

/** The hidden input behind a visible "Attach" button, which opens it with `input.current?.click()`. */
export function FileInput({ input, onFiles }: { input: RefObject<HTMLInputElement | null>; onFiles: (files: File[]) => void }) {
  return (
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
  );
}

/** A file dropped beside the place that takes files would otherwise replace the page with the file. */
export function useSafeDrops() {
  useEffect(() => {
    const keep = (event: DragEvent) => event.dataTransfer?.types.includes("Files") && event.preventDefault();
    window.addEventListener("dragover", keep);
    window.addEventListener("drop", keep);
    return () => {
      window.removeEventListener("dragover", keep);
      window.removeEventListener("drop", keep);
    };
  }, []);
}

/** A file on its way, with its progress, or one that was not attached, with the reason. */
export function UploadRow({ upload, onRetry, onRemove }: { upload: Upload; onRetry: () => void; onRemove: () => void }) {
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
