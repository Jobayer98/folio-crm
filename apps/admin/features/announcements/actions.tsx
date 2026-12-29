"use client";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowRight, CalendarClock, Pencil, Rocket } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type MenuEntry, useToast } from "../../components/overlays";
import { ErrorState } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { useSession } from "../shell/public";
import { type Announcement, Banner, businessesText, pathOf, useAnnouncement, useRefresh } from "./data";

type Step = "publish" | "archive";
/** A draft with a start ahead waits for it; everything else is shown at once. */
export const isForLater = ({ status, startsAt }: Pick<Announcement, "status" | "startsAt">) => status === "DRAFT" && startsAt !== null && Date.parse(startsAt) > Date.now();
export const canEdit = ({ status }: Pick<Announcement, "status">) => status === "DRAFT" || status === "SCHEDULED";

/** What may be done to an announcement now, as menu entries, and the dialogs that ask first. */
export function useAnnouncementActions() {
  const { can } = useSession();
  const [open, setOpen] = useState<{ step: Step; announcement: Announcement }>();
  const manage = can("content.manage");
  const ask = (step: Step, announcement: Announcement) => setOpen({ step, announcement });
  const close = () => setOpen(undefined);
  const menu = (announcement: Announcement): MenuEntry[] => {
    const later = isForLater(announcement);
    const { id, status } = announcement;
    return [
      { label: "View", icon: ArrowRight, href: `/announcements/${id}` },
      ...(manage && canEdit(announcement)
        ? ([
            { label: "Edit", icon: Pencil, href: `/announcements/${id}/edit` },
            { label: later ? "Schedule" : "Publish now", icon: later ? CalendarClock : Rocket, onSelect: () => ask("publish", announcement) },
          ] as const)
        : []),
      ...(manage && status !== "ARCHIVED" ? (["separator", { label: "Archive", icon: Archive, danger: true, onSelect: () => ask("archive", announcement) }] as const) : []),
    ];
  };
  const dialog = open && (open.step === "publish" ? <PublishDialog announcement={open.announcement} close={close} /> : <ArchiveDialog announcement={open.announcement} close={close} />);
  return { manage, menu, ask, dialog };
}

function useChange(id: string) {
  const client = useQueryClient();
  const refresh = useRefresh();
  return async (step: Step, body: object) => {
    try {
      const { data } = await api<Schema["OperatorAnnouncementResponse"]>("POST", `${pathOf(id)}/${step}`, { body });
      // The page behind the dialog must not offer what is no longer possible while it reads again.
      client.setQueryData(["announcement", id], { data });
    } catch (error) {
      if (error instanceof ApiFailure && error.status === 409) await refresh();
      throw error;
    }
    void refresh();
  };
}

export function PublishDialog({ announcement, close }: { announcement: Announcement; close: () => void }) {
  const { id, title, version, endsAt, startsAt, priority } = announcement;
  const [later] = useState(() => isForLater(announcement));
  const detail = useAnnouncement(id);
  const change = useChange(id);
  const toast = useToast();
  const reach = detail.data?.reach;
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={later ? "Schedule this announcement?" : "Publish this announcement now?"}
      confirmLabel={later ? "Schedule" : "Publish now"}
      danger={priority === "CRITICAL"}
      waiting={reach === undefined}
      impact={[
        reach === undefined ? "Counting the businesses it is for…" : `Members of ${businessesText(reach)} see it.`,
        later && startsAt ? `It appears on ${dateTime(startsAt)}. Until then you can still change it.` : "It appears within a few minutes, or when a page is loaded again. After that it can’t be changed, only archived.",
        endsAt ? `It goes away on ${dateTime(endsAt)}.` : "It stays until you archive it.",
      ]}
      onConfirm={async () => {
        await change("publish", { version, timing: later ? "SCHEDULED" : "NOW" });
        toast(later ? "Announcement scheduled" : "Announcement published", { detail: title });
      }}
    >
      {detail.isError && detail.data === undefined ? <ErrorState error={detail.error} onRetry={() => detail.refetch()} retrying={detail.isFetching} /> : <Banner {...announcement} />}
    </ConfirmDialog>
  );
}

function ArchiveDialog({ announcement: { id, title, version, status }, close }: { announcement: Announcement; close: () => void }) {
  const change = useChange(id);
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title="Archive this announcement?"
      confirmLabel="Archive"
      danger
      impact={[status === "PUBLISHED" ? "It disappears from the CRM for everyone." : "It will never be shown.", "It stays in this list, and can’t be published again."]}
      onConfirm={async () => {
        await change("archive", { version });
        toast("Announcement archived", { detail: title });
      }}
    />
  );
}
