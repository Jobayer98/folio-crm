"use client";
import { contactName, formatPhone } from "@folio/contracts/customers";
import { X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type RefObject, useEffect, useMemo, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { RadioGroupField } from "../../components/shared/radio-group-field";
import { TextSkeleton, times } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { useCustomFields, usePickList } from "../customization/public";
import { ApiFailure, failureMessage, failureReference, failureScope } from "../tenancy/public";
import type { Company, Contact, MergeEntity, MergeJob, MergeSide } from "./api";
import { CompanyPicker } from "./company-picker";
import { ContactPicker } from "./contact-picker";
import { useMerge, useMergeCommands, useMergePreview } from "./queries";

type MergeRecord = Contact | Company;
type Field = { key: string; label: string; show: (record: MergeRecord) => string | null };

const recordWords: Record<string, [string, string]> = {
  CONTACTS: ["contact", "contacts"],
  DEALS: ["deal", "deals"],
  DEAL_CONTACTS: ["deal", "deals"],
  CONVERSATIONS: ["conversation", "conversations"],
  LEADS: ["converted lead", "converted leads"],
  ACTIVITIES: ["activity", "activities"],
  TASKS: ["task", "tasks"],
  QUOTES: ["quote", "quotes"],
  MEETINGS: ["meeting", "meetings"],
  FILES: ["file", "files"],
  TICKETS: ["ticket", "tickets"],
  CONSENTS: ["consent record", "consent records"],
};

const nameOf = (entity: MergeEntity, record: MergeRecord) => (entity === "CONTACT" ? contactName(record as Contact) : (record as Company).name);
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().replaceAll("-", "") : `${Date.now()}${Math.random()}`.replace(/\D/g, ""));

/** "2 deals, 1 activity and 3 tasks" from the preview counts; rows of the same kind add up. */
function movesText(counts: ReadonlyArray<{ records: string; count: number }>) {
  const totals = new Map<string, number>();
  for (const c of counts) if (c.count > 0) totals.set(c.records, (totals.get(c.records) ?? 0) + c.count);
  const parts = [...totals].map(([records, n]) => {
    const [one, many] = recordWords[records] ?? [records.toLowerCase(), records.toLowerCase()];
    return `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
  });
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * The merge dialog (Customers BR-CUS-022, BR-CUS-023): pick the other record, the one to keep and, for each field that
 * differs, the value to keep. The server checks every rule again; afterwards the page moves to the kept record, where a
 * banner shows the progress and offers undo.
 */
export function MergeDialog({
  workspaceId,
  entity,
  record,
  open,
  onClose,
  returnFocusTo,
  initialOtherId,
}: {
  workspaceId: string;
  entity: MergeEntity;
  record: MergeRecord;
  open: boolean;
  onClose: () => void;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  /** The other record, when the dialog opens from a duplicate hint. */
  initialOtherId?: string | undefined;
}) {
  const router = useRouter();
  const [otherId, setOtherId] = useState(initialOtherId && initialOtherId !== record.id ? initialOtherId : "");
  const [otherName, setOtherName] = useState("");
  const [keepThis, setKeepThis] = useState(true);
  const [choices, setChoices] = useState<Record<string, "THIS" | "OTHER">>({});
  const [key] = useState(newKey);
  const survivorId = keepThis ? record.id : otherId;
  const loserId = keepThis ? otherId : record.id;
  const preview = useMergePreview(workspaceId, entity, survivorId, loserId);
  const { merge } = useMergeCommands(workspaceId);
  const stages = usePickList(workspaceId, "LIFECYCLE_STAGE");
  const custom = useCustomFields(workspaceId, entity);
  const noun = entity === "CONTACT" ? "contact" : "company";
  const plural = entity === "CONTACT" ? "contacts" : "companies";

  const fields = useMemo<Field[]>(() => {
    const text = (k: string) => (r: MergeRecord) => ((r as unknown as Record<string, string | null>)[k] ?? null);
    const builtIn: Field[] =
      entity === "CONTACT"
        ? [
            { key: "firstName", label: "First name", show: text("firstName") },
            { key: "lastName", label: "Last name", show: text("lastName") },
            { key: "email", label: "Email", show: text("email") },
            { key: "phone", label: "Phone", show: (r) => ((r as Contact).phone ? formatPhone((r as Contact).phone as string) : null) },
            { key: "jobTitle", label: "Job title", show: text("jobTitle") },
            { key: "companyId", label: "Company", show: (r) => (r as Contact).companyName ?? ((r as Contact).companyRestricted ? "A company you can't see" : null) },
          ]
        : [
            { key: "name", label: "Name", show: text("name") },
            { key: "domain", label: "Domain", show: text("domain") },
            { key: "website", label: "Website", show: text("website") },
            { key: "industry", label: "Industry", show: text("industry") },
            { key: "phone", label: "Phone", show: (r) => ((r as Company).phone ? formatPhone((r as Company).phone as string) : null) },
            { key: "address", label: "Address", show: text("address") },
          ];
    const shared: Field[] = [
      { key: "lifecycleStage", label: "Lifecycle stage", show: (r) => (r.lifecycleStage ? stages.label(r.lifecycleStage) : null) },
      { key: "ownerMembershipId", label: "Owner", show: (r) => r.ownerName },
    ];
    const customFields: Field[] = (custom.data ?? [])
      .filter((f) => !f.archived)
      .map((f) => ({
        key: `customFields.${f.key}`,
        label: f.label,
        show: (r) => {
          const value = r.customFields[f.key];
          if (value === undefined || value === null) return null;
          return Array.isArray(value) ? value.join(", ") : String(value);
        },
      }));
    return [...builtIn, ...shared, ...customFields];
  }, [entity, stages, custom.data]);

  const data = preview.data;
  const thisSide = data ? (keepThis ? data.survivor : data.loser) : undefined;
  const otherSide = data ? (keepThis ? data.loser : data.survivor) : undefined;
  const differing = thisSide && otherSide ? fields.filter((f) => f.show(thisSide) !== f.show(otherSide)) : [];
  const moves = data ? movesText(data.counts) : null;
  const survivorName = data ? nameOf(entity, data.survivor as MergeRecord) : "";
  const loserName = data ? nameOf(entity, data.loser as MergeRecord) : "";
  const loserTags = data ? (data.loser as MergeRecord).tagIds.length : 0;
  const refusal = preview.error instanceof ApiFailure && preview.error.status === 409;

  const reset = () => {
    setChoices({});
    merge.reset();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !merge.isPending && onClose()}>
      <DialogContent
        title={`Merge ${plural}`}
        description="Choose the record to keep and, for each field that differs, the value to keep."
        className="w-[min(44rem,calc(100vw-2rem))]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          noValidate
          className="grid min-w-0 gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!data) return;
            const resolution: Record<string, MergeSide> = {};
            for (const f of differing) {
              const pick = choices[f.key] ?? (keepThis ? "THIS" : "OTHER");
              const survivorIsThis = keepThis;
              resolution[f.key] = (pick === "THIS") === survivorIsThis ? "SURVIVOR" : "LOSER";
            }
            merge.mutate(
              {
                entity,
                key,
                body: {
                  survivorId: data.survivor.id,
                  loserId: data.loser.id,
                  resolution,
                  expectedVersions: { survivor: data.survivor.version, loser: data.loser.version },
                },
              },
              {
                onSuccess: (job) => {
                  onClose();
                  router.push(`/w/${workspaceId}/${plural}/${job.survivorId}?merge=${job.id}`);
                },
              },
            );
          }}
        >
          {entity === "CONTACT" ? (
            <ContactPicker
              workspaceId={workspaceId}
              id="merge-other"
              label="Merge with"
              required
              value={otherId}
              exclude={[record.id]}
              placeholder="Search contacts"
              onChange={(id, name) => {
                setOtherId(id);
                setOtherName(name);
                reset();
              }}
            />
          ) : (
            <CompanyPicker
              workspaceId={workspaceId}
              id="merge-other"
              label="Merge with"
              value={otherId}
              selectedLabel={otherName || (otherSide ? nameOf(entity, otherSide as MergeRecord) : "")}
              emptyLabel="Choose a company"
              onChange={(id, name) => {
                setOtherId(id === record.id ? "" : id);
                setOtherName(name);
                reset();
              }}
            />
          )}

          {otherId &&
            (failureScope(preview) === "load" ? (
              <ErrorState
                tone={refusal ? "warning" : "danger"}
                message={failureMessage(preview.error)}
                requestId={failureReference(preview.error)}
                onRetry={refusal ? undefined : () => void preview.refetch()}
              />
            ) : !data ? (
              <div aria-busy="true" className="grid gap-3">
                <LoadingStatus label="Comparing the two records" />
                <div aria-hidden="true" className="grid gap-3">
                  <TextSkeleton className="w-48" />
                  {times(3).map((row) => (
                    <Skeleton key={row} className="h-16 rounded-control" />
                  ))}
                </div>
              </div>
            ) : (
              <>
                <RadioGroupField
                  name="merge-keep"
                  legend={`The ${noun} to keep`}
                  required
                  value={keepThis ? "THIS" : "OTHER"}
                  onChange={(value) => {
                    setKeepThis(value === "THIS");
                    reset();
                  }}
                  listClassName="md:grid-cols-2"
                  options={[
                    { value: "THIS", label: nameOf(entity, record), description: "This record" },
                    { value: "OTHER", label: otherName || nameOf(entity, (keepThis ? data.loser : data.survivor) as MergeRecord), description: "The one you chose" },
                  ]}
                />
                {differing.length === 0 ? (
                  <p className="m-0 text-sm text-ink-muted">Every field holds the same value in both records.</p>
                ) : (
                  <div className="grid gap-4">
                    {differing.map((f) => (
                      <RadioGroupField
                        key={f.key}
                        name={`merge-${f.key.replace(".", "-")}`}
                        legend={f.label}
                        value={choices[f.key] ?? (keepThis ? "THIS" : "OTHER")}
                        onChange={(value) => setChoices((current) => ({ ...current, [f.key]: value }))}
                        listClassName="md:grid-cols-2"
                        options={[
                          { value: "THIS", label: (thisSide && f.show(thisSide)) ?? "Empty" },
                          { value: "OTHER", label: (otherSide && f.show(otherSide)) ?? "Empty" },
                        ]}
                      />
                    ))}
                  </div>
                )}
                <div role="note" className="grid gap-1 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm">
                  <p className="m-0 font-medium text-ink">
                    {moves ? `Moves to ${survivorName}: ${moves}.` : `Nothing else points at ${loserName}.`}
                  </p>
                  <p className="m-0 text-ink-muted">
                    {loserTags > 0 && "Tags from both are kept. "}
                    {loserName} is archived as merged, and links to it lead to {survivorName}. You can undo the merge for a while
                    afterwards, while nothing involved has changed.
                  </p>
                </div>
              </>
            ))}

          {merge.error && (
            <ErrorState
              tone={merge.error instanceof ApiFailure && merge.error.status === 409 ? "warning" : "danger"}
              message={failureMessage(merge.error)}
              requestId={failureReference(merge.error)}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={merge.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={merge.isPending} pendingLabel="Merging…" disabled={!data}>
              Merge {plural}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * On the kept record after a merge (`?merge=`): progress while references move, then the result with Undo while the
 * window lasts (BR-CUS-026). Closing it drops the flag from the address.
 */
export function MergeBanner({ workspaceId, onDone }: { workspaceId: string; onDone: (message: string) => void }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const jobId = params.get("merge");
  const job = useMerge(workspaceId, jobId);
  const { undo } = useMergeCommands(workspaceId);
  if (!jobId) return null;
  const close = () => router.replace(pathname, { scroll: false });
  if (failureScope(job) === "load") {
    return <ErrorState message={failureMessage(job.error)} requestId={failureReference(job.error)} onRetry={() => void job.refetch()} />;
  }
  if (!job.data) {
    return (
      <div aria-busy="true" className="rounded-control border border-border-subtle bg-surface p-4">
        <LoadingStatus label="Loading the merge" />
        <TextSkeleton className="w-64 max-w-full" />
      </div>
    );
  }
  const data: MergeJob = job.data;
  const moved = data.counts.reduce((sum, c) => sum + c.moved, 0);
  const expected = data.counts.reduce((sum, c) => sum + c.preview, 0);
  const tone =
    data.status === "COMPLETED"
      ? "bg-success-tint"
      : data.status === "FAILED"
        ? "bg-warning-tint"
        : "bg-surface-subtle";
  const text =
    data.status === "RUNNING"
      ? { title: "Merging…", body: `${moved.toLocaleString("en")} of ${expected.toLocaleString("en")} references moved so far.` }
      : data.status === "COMPLETED"
        ? { title: "Merged into this record", body: `${moved.toLocaleString("en")} ${moved === 1 ? "reference" : "references"} moved.` }
        : data.status === "FAILED"
          ? { title: "The merge paused", body: "It continues automatically within a few minutes; nothing moves twice." }
          : { title: "The merge was undone", body: "Both records and everything that moved are as they were." };
  return (
    <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-control border border-border-subtle p-4 text-sm ${tone}`}>
      <p className="m-0 grid min-w-0 gap-0.5">
        <strong className="text-ink">{text.title}</strong>
        <span className="text-ink-muted">{text.body}</span>
      </p>
      <div className="flex items-center gap-2">
        {data.undoable && (
          <Button size="sm" pending={undo.isPending} pendingLabel="Undoing…" onClick={() => undo.mutate(data.id, { onSuccess: () => onDone("Merge undone.") })}>
            Undo
          </Button>
        )}
        <Button size="icon" variant="ghost" aria-label="Close" onClick={close}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {undo.error && (
        <div className="basis-full">
          <ErrorState tone="warning" message={failureMessage(undo.error)} requestId={failureReference(undo.error)} />
        </div>
      )}
    </div>
  );
}

/** A merged record is a tombstone: its page moves to the record it was merged into (BR-CUS-025). */
export function useMergedRedirect(workspaceId: string, plural: "contacts" | "companies", mergedIntoId: string | null | undefined) {
  const router = useRouter();
  useEffect(() => {
    if (mergedIntoId) router.replace(`/w/${workspaceId}/${plural}/${mergedIntoId}?mergedFrom=1`);
  }, [mergedIntoId, plural, router, workspaceId]);
}

/** Shown once after the page moved here from a merged record (`?mergedFrom=1`). */
export function MergedFromNotice({ noun }: { noun: "contact" | "company" }) {
  const params = useSearchParams();
  if (params.get("mergedFrom") !== "1") return null;
  return (
    <p role="status" className="m-0 rounded-control border border-border-subtle bg-surface-subtle p-4 text-sm text-ink-muted">
      The {noun} you opened was merged into this one.
    </p>
  );
}
