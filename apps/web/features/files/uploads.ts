"use client";
import { cleanFileName, fileExtension } from "@folio/contracts/files";
import { useCallback, useRef, useState } from "react";
import { fileFailure, fileSize, typeProblem } from "./labels";

/** A file on its way, or one that was not attached and why. */
export interface Upload {
  id: string;
  file: File;
  /** From 0 to 1 of what has left the browser. */
  sent: number;
  state: "waiting" | "sending" | "failed";
  problem?: { message: string; requestId?: string | undefined; retryable: boolean };
}

/** What can be said about a file before it is sent. */
function refusal(file: File, maxBytes: number) {
  if (!fileExtension(cleanFileName(file.name))) return `This type of file is not accepted. ${typeProblem}`;
  if (file.size === 0) return "The file is empty.";
  if (file.size > maxBytes) return `The file is ${fileSize(file.size)}. The limit is ${fileSize(maxBytes)}.`;
  return null;
}

/** Sends one file. `key` is the same when that file is tried again. */
export type SendFile<T> = (file: File, key: string, signal: AbortSignal, onProgress: (sent: number, total: number) => void) => Promise<T>;

/**
 * Sends files one after another, in the order they were chosen. Leaving the page does not stop a file that is on its
 * way; only `cancel` does. `send` and `onAttached` must keep their identity between renders.
 */
export function useUploads<T>({ send: deliver, maxBytes, onAttached }: { send: SendFile<T>; maxBytes: number; onAttached: (attached: T) => Promise<unknown> }) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const last = useRef<Promise<void>>(Promise.resolve());
  const running = useRef(new Map<string, AbortController>());
  const change = useCallback((id: string, next: Partial<Upload>) => setUploads((all) => all.map((one) => (one.id === id ? { ...one, ...next } : one))), []);
  const drop = useCallback((id: string) => setUploads((all) => all.filter((one) => one.id !== id)), []);

  const send = useCallback(
    (id: string, file: File) => {
      const stop = new AbortController();
      running.current.set(id, stop);
      last.current = last.current.then(async () => {
        if (stop.signal.aborted) return;
        change(id, { state: "sending" });
        try {
          const attached = await deliver(file, id, stop.signal, (sent, total) => change(id, { sent: total > 0 ? sent / total : 0 }));
          // The list shows it before its progress goes, so that nothing jumps.
          await onAttached(attached).catch(() => undefined);
          drop(id);
        } catch (error) {
          if (!stop.signal.aborted) change(id, { state: "failed", problem: fileFailure(error) });
        } finally {
          running.current.delete(id);
        }
      });
    },
    [deliver, onAttached, change, drop],
  );

  const add = useCallback(
    (chosen: readonly File[]) => {
      const added = chosen.map((file): Upload => {
        const message = refusal(file, maxBytes);
        return { id: crypto.randomUUID(), file, sent: 0, ...(message ? { state: "failed", problem: { message, retryable: false } } : { state: "waiting" }) };
      });
      setUploads((all) => [...all, ...added]);
      for (const upload of added) if (upload.state === "waiting") send(upload.id, upload.file);
    },
    [maxBytes, send],
  );

  return {
    uploads,
    add,
    /** Sends a failed file again under its own key, so that one that arrived after all is not attached twice. */
    retry: ({ id, file }: Upload) => {
      setUploads((all) => all.map((one) => (one.id === id ? { id, file, sent: 0, state: "waiting" } : one)));
      send(id, file);
    },
    cancel: ({ id }: Upload) => {
      running.current.get(id)?.abort();
      drop(id);
    },
    dismiss: ({ id }: Upload) => drop(id),
  };
}
