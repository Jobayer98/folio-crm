"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Ban, CircleCheck, CircleX, Clock, Hourglass, OctagonX, Play, RotateCw } from "lucide-react";
import { useCallback, useState } from "react";
import { ConfirmDialog, type MenuEntry, useToast } from "../../components/overlays";
import { Badge } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { useSession } from "../shell/public";

export type Job = Schema["OperatorJobSummary"];
export const queues = { events: "Events", jobs: "Jobs", "long-jobs": "Long jobs" } as const;
export const statuses = {
  pending: { label: "Pending", tone: "neutral", icon: Clock, hint: "Now" },
  running: { label: "Running", tone: "info", icon: Play, hint: "Now" },
  delayed: { label: "Delayed", tone: "warning", icon: Hourglass, hint: "Waiting for their time" },
  failed: { label: "Failed", tone: "danger", icon: CircleX, hint: "Repeating cannot help" },
  dead: { label: "Dead", tone: "danger", icon: OctagonX, hint: "Out of attempts" },
  completed: { label: "Completed", tone: "success", icon: CircleCheck, hint: "Last 24 hours" },
  cancelled: { label: "Cancelled", tone: "neutral", icon: Ban, hint: "" },
} as const;
export const JobStatus = ({ status }: { status: Job["status"] }) => (
  <Badge tone={statuses[status].tone} icon={statuses[status].icon}>
    {statuses[status].label}
  </Badge>
);

export const jobPath = ({ queue, id }: Pick<Job, "queue" | "id">) => `${queue}/${encodeURIComponent(id)}`;
export const useJobCounts = () => useQuery({ queryKey: ["jobs-summary"], queryFn: ({ signal }) => api<Schema["OperatorJobCountsResponse"]>("GET", "jobs-summary", { signal }) });
export function useRefreshJobs() {
  const client = useQueryClient();
  return useCallback(() => Promise.all([["table", "jobs"], ["job"], ["jobs-summary"], ["health"], ["platform-status"], ["overview"]].map((queryKey) => client.invalidateQueries({ queryKey }))), [client]);
}

/** What the administrator may do with a job now, and the dialog that asks first (BR-OPS-036). */
export function useJobActions() {
  const { can } = useSession();
  const refresh = useRefreshJobs();
  const toast = useToast();
  const [chosen, setChosen] = useState<{ action: "retry" | "cancel"; job: Job }>();
  const [open, setOpen] = useState(false);
  const choose = (action: "retry" | "cancel", job: Job) => {
    setChosen({ action, job });
    setOpen(true);
  };
  const entries = (job: Job): Array<Exclude<MenuEntry, "separator">> =>
    can("operations.manage")
      ? [
          ...(job.canRetry ? [{ label: job.status === "delayed" ? "Run now" : "Retry", icon: RotateCw, onSelect: () => choose("retry", job) }] : []),
          ...(job.canCancel ? [{ label: "Cancel job", icon: CircleX, danger: true, onSelect: () => choose("cancel", job) }] : []),
        ]
      : [];
  const menu = (job: Job): MenuEntry[] => [{ label: "View job", icon: ArrowRight, href: `/jobs/${jobPath(job)}` }, ...entries(job)];

  async function confirm(reason: string | undefined) {
    if (!chosen) return;
    const { action, job } = chosen;
    try {
      await api("POST", `jobs/${jobPath(job)}/${action}`, action === "cancel" ? { body: { reason } } : {});
    } catch (error) {
      // It moved on meanwhile: the page behind the dialog shows where to.
      if (error instanceof ApiFailure && (error.status === 409 || error.status === 404)) void refresh();
      throw error;
    }
    toast(action === "retry" ? "Job queued again" : "Job cancelled", { detail: job.name });
    await refresh();
  }
  const dialog = chosen && (
    <ConfirmDialog
      open={open}
      onOpenChange={setOpen}
      onConfirm={({ reason }) => confirm(reason)}
      {...(chosen.action === "cancel"
        ? {
            title: "Cancel this job?",
            confirmLabel: "Cancel job",
            danger: true,
            reason: true,
            impact: [`${chosen.job.name} is removed from the queue and does not run.`, "What it was for ends as failed or cancelled where people see it.", "This cannot be undone. The work has to be started again."],
          }
        : chosen.job.status === "delayed"
          ? { title: "Run this job now?", confirmLabel: "Run now", impact: [`${chosen.job.name} does not wait for its time.`] }
          : {
              title: "Retry this job?",
              confirmLabel: "Retry job",
              impact: [`${chosen.job.name} runs again with the same data.`, "Work that was already done is skipped. An email that was already sent cannot be taken back.", "If the cause is still there, it fails again."],
            })}
    />
  );
  return { entries, menu, dialog };
}
