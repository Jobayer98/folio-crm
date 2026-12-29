"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { useRef } from "react";
import { Button } from "../../components/ui/button";
import { cn } from "../../lib/cn";
import { ApiFailure, useSession, useWorkspaceId } from "../tenancy/public";
import { announcementsApi } from "./api";

/** A tab stays open for hours, so it looks again now and then for a message that begins or ends. */
const REFRESH_MS = 5 * 60_000;

const looks = {
  INFO: { icon: Info, box: "border-info/30 bg-info-tint", tone: "text-info" },
  IMPORTANT: { icon: CircleAlert, box: "border-warning/30 bg-warning-tint", tone: "text-warning" },
  CRITICAL: { icon: TriangleAlert, box: "border-danger/30 bg-danger-tint", tone: "text-danger" },
} as const;

/**
 * Folio's own message above every page: one at a time, the most important first. A member closes an information for
 * good. A message that can't be read is not worth an error on every page, so it is left out until the next look.
 */
export function AnnouncementBanner() {
  const workspaceId = useWorkspaceId();
  const { identity } = useSession();
  const client = useQueryClient();
  const place = useRef<HTMLDivElement>(null);
  const queryKey = ["identity", identity.id, "workspace", workspaceId, "announcements"] as const;
  const { data } = useQuery({ queryKey, queryFn: ({ signal }) => announcementsApi.list(workspaceId, signal), refetchInterval: REFRESH_MS });
  const dismiss = useMutation({
    mutationFn: (id: string) => announcementsApi.dismiss(workspaceId, id),
    onSuccess: async (left) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, left);
      // The button that had the focus is gone.
      place.current?.focus();
    },
    // Taken back or changed meanwhile: what is shown is out of date.
    onError: (error) => error instanceof ApiFailure && error.status < 500 && client.invalidateQueries({ queryKey }),
  });
  const message = data?.[0];
  const look = message && looks[message.priority];
  return (
    <div ref={place} tabIndex={-1} className="outline-none">
      {message && look && (
        <section aria-label="Message from Folio" className={cn("mb-6 flex max-w-work items-start gap-3 rounded-surface border px-4 py-3 text-sm", look.box)}>
          <look.icon className={cn("mt-0.5 size-4 shrink-0", look.tone)} aria-hidden="true" />
          <div className="grid min-w-0 flex-1 gap-0.5 [overflow-wrap:anywhere]">
            <span className="font-medium text-ink">{message.title}</span>
            <span className="text-ink-muted">{message.message}</span>
            {dismiss.isError && dismiss.variables === message.id && (
              <span role="alert" className="text-danger">
                This message could not be closed. Try again.
              </span>
            )}
          </div>
          {message.dismissible && (
            <Button variant="ghost" size="icon" className="-my-1 -mr-2 shrink-0" aria-label="Close this message" pending={dismiss.isPending} onClick={() => dismiss.mutate(message.id)}>
              <X aria-hidden="true" />
            </Button>
          )}
        </section>
      )}
    </div>
  );
}
