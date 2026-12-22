"use client";
import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import type { ConversationMessage } from "./api";

/** A very long email scrolls inside its frame instead of stretching the thread without end. */
const MAX_HEIGHT = 4000;

/**
 * An email in its own layout (BR-COM-012). The server cleaned it; here it sits in a frame that may not run scripts,
 * send forms or reach this page. Remote images stay hidden until the reader asks, because loading one tells its sender
 * that the email was opened. When the layout cannot be loaded, the plain text shows instead.
 */
export function EmailBody({ workspaceId, message, from }: { workspaceId: string; message: ConversationMessage; from: string }) {
  const [images, setImages] = useState(false);
  const [state, setState] = useState<"loading" | "shown" | "failed">("loading");
  const [height, setHeight] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  useEffect(() => () => observer.current?.disconnect(), []);

  /** The frame is as tall as its content, also after images arrive or the window narrows. */
  const loaded = () => {
    const inside = frame.current?.contentDocument;
    if (!inside?.body || inside.contentType !== "text/html" || !inside.querySelector('meta[name="referrer"]')) return setState("failed");
    const fit = () => setHeight(Math.min(MAX_HEIGHT, inside.documentElement.scrollHeight));
    observer.current?.disconnect();
    observer.current = new ResizeObserver(fit);
    observer.current.observe(inside.body);
    fit();
    setState("shown");
  };

  if (state === "failed") {
    return (
      <div className="grid gap-2">
        <p className="m-0 text-xs text-ink-muted">The email's own layout could not be loaded. This is its text.</p>
        <div className="text-sm whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{message.text}</div>
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {message.remoteImages && !images && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-surface-muted px-3 py-2 text-sm text-ink-muted">
          <span className="flex items-center gap-2">
            <ImageOff className="size-4 shrink-0" aria-hidden="true" />
            Images are hidden to protect your privacy.
          </span>
          <Button
            size="sm"
            onClick={() => {
              setImages(true);
              setState("loading");
            }}
          >
            Show images
          </Button>
        </div>
      )}
      {state === "loading" && (
        <div aria-busy="true" className="grid gap-2">
          <LoadingStatus label="Loading email" />
          <TextSkeleton className="w-full" />
          <TextSkeleton className="w-3/4" />
        </div>
      )}
      <iframe
        ref={frame}
        // Another address is another document: the frame is replaced, not navigated, so Back still leaves the thread.
        key={String(images)}
        title={`Email from ${from}`}
        src={`/api/v1/workspaces/${workspaceId}/messages/${message.id}/body${images ? "?images=show" : ""}`}
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        onLoad={loaded}
        style={{ height }}
        className={cn("block w-full min-w-0 rounded-control border-0 bg-white", state === "loading" && "invisible absolute")}
      />
    </div>
  );
}
