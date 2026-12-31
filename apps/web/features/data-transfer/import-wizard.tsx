"use client";
import { Check, ChevronLeft, CircleCheck, Download, FileUp, Info, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type DragEvent, useId, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { ButtonSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Skeleton } from "../../components/ui/skeleton";
import { cn } from "../../lib/cn";
import { ApiFailure, failureReference, failureScope, roleLabel, useMembers, useMembership, useWorkspaceId } from "../tenancy/public";
import { dataTransferApi, type ImportColumn, type ImportEntity, type ImportJob } from "./api";
import { entityLabels, fileSize, importEntities, importFailure, maxBytes } from "./labels";
import { useImportIssues, useImportJob, useRememberJob } from "./queries";

const steps = ["Upload", "Map columns", "Review", "Import"] as const;

/** Which of the four steps (Data transfer §J) a job is at; checking and importing come after the mapping. */
function Steps({ current }: { current: number }) {
  return (
    <ol className="m-0 grid list-none grid-cols-2 gap-2 p-0 md:grid-cols-4" aria-label="Import steps">
      {steps.map((label, index) => {
        const state = index < current ? "done" : index === current ? "current" : "todo";
        return (
          <li
            key={label}
            aria-current={state === "current" ? "step" : undefined}
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-control border px-3 py-2 text-sm",
              state === "current" ? "border-action bg-action-tint font-medium text-ink" : "border-border-subtle text-ink-muted",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid size-5 shrink-0 place-items-center rounded-full text-xs tabular-nums",
                state === "done" ? "bg-success text-on-brand" : state === "current" ? "bg-action text-on-brand" : "bg-surface-muted text-ink-muted",
              )}
            >
              {state === "done" ? <Check className="size-3" /> : index + 1}
            </span>
            <span className="truncate">{label}</span>
            {state === "done" && <span className="sr-only">(done)</span>}
          </li>
        );
      })}
    </ol>
  );
}

const panel = "grid min-w-0 gap-5 rounded-control border border-border-subtle bg-surface p-4 md:p-6";

/**
 * The import wizard at `/w/{workspaceId}/imports/new` (Data transfer §J): upload a CSV, map its columns, review the
 * dry run, then import. The job's ID is in the address (`?job=`), so leaving and coming back resumes at the job's step.
 */
export function ImportWizard() {
  const workspaceId = useWorkspaceId();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const jobId = params.get("job");
  const asked = params.get("entity");
  const membership = useMembership(workspaceId);
  const job = useImportJob(workspaceId, jobId);
  const [remapping, setRemapping] = useState(false);
  const modules = membership.data?.modules;
  // Only what the plan includes is offered; an address that asks for something else gets the first of these.
  const offered = importEntities.filter((each) => !modules || modules.includes(entityLabels[each].module));
  const entity: ImportEntity = job.data?.entity ?? offered.find((each) => each === asked) ?? offered[0] ?? "CONTACT";
  const labels = entityLabels[entity];
  const back = `/w/${workspaceId}/${labels.list}`;

  const header = (
    <div className="grid gap-3">
      <Link href={back} className="inline-flex w-fit items-center gap-1 text-sm font-medium no-underline">
        <ChevronLeft className="size-4" aria-hidden="true" />
        {labels.title}
      </Link>
      <PageHeader
        title={`Import ${labels.plural}`}
        actions={
          <Button asChild variant="ghost">
            <Link href={`/w/${workspaceId}/imports`}>All imports</Link>
          </Button>
        }
        description={
          job.data
            ? `${job.data.fileName} · ${job.data.rowCount.toLocaleString("en")} ${job.data.rowCount === 1 ? "row" : "rows"}. Nothing is saved until you confirm.`
            : "Add records from a spreadsheet. Nothing is saved until you confirm."
        }
      />
    </div>
  );

  if (membership.data && !membership.data.permissions.includes("data.import")) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <ErrorState message="Only Owners, Admins and Managers can import records." />
      </div>
    );
  }

  if (!jobId) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <Steps current={0} />
        <UploadStep
          entity={entity}
          offered={offered}
          onEntity={(next) => router.replace(`${pathname}?entity=${next}`, { scroll: false })}
          onUploaded={(created) => router.push(`${pathname}?job=${created.id}`)}
        />
      </div>
    );
  }

  const scope = failureScope(job);
  if (scope === "load") {
    const gone = job.error instanceof ApiFailure && job.error.status === 404;
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <ErrorState
          message={importFailure(job.error)}
          requestId={failureReference(job.error)}
          onRetry={gone ? undefined : () => void job.refetch()}
        />
        {gone && (
          <div>
            <Button asChild>
              <Link href={pathname}>Start a new import</Link>
            </Button>
          </div>
        )}
      </div>
    );
  }
  if (!job.data) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <Steps current={1} />
        <MappingSkeleton />
      </div>
    );
  }
  const data = job.data;
  const step = data.status === "UPLOADED" || data.status === "MAPPED" || (data.status === "VALIDATED" && remapping) ? 1 : data.status === "VALIDATING" || data.status === "VALIDATED" ? 2 : 3;
  return (
    <div className="grid min-w-0 gap-6">
      {header}
      {scope === "refresh" && <RefreshFailure requestId={failureReference(job.error)} onRetry={() => void job.refetch()} />}
      <Steps current={data.status === "CANCELLED" ? 1 : step} />
      {data.status === "CANCELLED" ? (
        <section className={panel} aria-labelledby="import-cancelled">
          <h2 id="import-cancelled" className="m-0 text-base font-semibold">
            This import was cancelled
          </h2>
          <p className="m-0 text-sm text-ink-muted">Nothing more from {data.fileName} will be imported. Its rows are deleted after 7 days.</p>
          <div>
            <Button asChild variant="primary">
              <Link href={`${pathname}?entity=${data.entity}`}>Start a new import</Link>
            </Button>
          </div>
        </section>
      ) : step === 1 ? (
        <MappingStep key={data.id} job={data} back={back} onChecked={() => setRemapping(false)} />
      ) : step === 2 ? (
        <ReviewStep job={data} onRemap={() => setRemapping(true)} />
      ) : (
        <ImportStep job={data} back={back} />
      )}
    </div>
  );
}

/** Step 1: what to import, and the file. The file is checked by the server; only its size is checked here first. */
function UploadStep({ entity, offered, onEntity, onUploaded }: { entity: ImportEntity; offered: ImportEntity[]; onEntity: (entity: ImportEntity) => void; onUploaded: (job: ImportJob) => void }) {
  const workspaceId = useWorkspaceId();
  const remember = useRememberJob(workspaceId);
  const input = useRef<HTMLInputElement>(null);
  const chooser = useRef<HTMLButtonElement>(null);
  const hintId = useId();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const [pending, setPending] = useState(false);
  const [dragging, setDragging] = useState(false);
  // One key per chosen file: a retry after a lost answer returns the same job instead of a second one.
  const key = useMemo(() => (file ? crypto.randomUUID() : ""), [file]);

  const choose = (next: File | undefined) => {
    setError(null);
    if (!next) return;
    if (next.size > maxBytes) {
      setFile(null);
      setError({ message: "The file is larger than 5 MB. Split it into smaller files." });
      return;
    }
    if (next.size === 0) {
      setFile(null);
      setError({ message: "The file is empty. Choose a CSV with a header row and at least one row." });
      return;
    }
    setFile(next);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    choose(event.dataTransfer.files[0]);
  };
  const upload = async () => {
    if (!file) {
      setError({ message: "Choose a CSV file to import." });
      chooser.current?.focus();
      return;
    }
    setPending(true);
    setError(null);
    try {
      const job = await dataTransferApi.createImport(workspaceId, entity, file, key);
      remember(job);
      onUploaded(job);
    } catch (failure) {
      setError({ message: importFailure(failure), requestId: failureReference(failure) });
      setPending(false);
    }
  };

  return (
    <section className={panel} aria-labelledby="upload-heading">
      <h2 id="upload-heading" className="sr-only">
        Upload
      </h2>
      <fieldset className="segmented" disabled={pending}>
        <legend className="sr-only">What to import</legend>
        {offered.map((option) => (
          <button key={option} type="button" className="segmented-item" aria-pressed={option === entity} onClick={() => onEntity(option)}>
            {entityLabels[option].title}
          </button>
        ))}
      </fieldset>
      <fieldset
        className={cn(
          "m-0 grid min-w-0 justify-items-center gap-2 rounded-control border border-dashed px-4 py-8 text-center transition-colors duration-(--motion-fast) motion-reduce:transition-none",
          dragging ? "border-action bg-action-tint" : "border-border",
        )}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={drop}
        disabled={pending}
      >
        <legend className="sr-only">CSV file</legend>
        <FileUp className="size-6 text-ink-subtle" aria-hidden="true" />
        {file ? (
          <p className="m-0 text-sm font-medium [overflow-wrap:anywhere]">
            {file.name} <span className="font-normal text-ink-muted">· {fileSize(file.size)}</span>
          </p>
        ) : (
          <p className="m-0 text-sm font-medium">Choose a CSV file or drop it here</p>
        )}
        <p id={hintId} className="m-0 text-meta text-ink-muted">
          UTF-8, up to 5 MB and 10,000 rows. The first row must name the columns.
        </p>
        <input
          ref={input}
          id="import-file"
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          // The visible button opens it; one tab stop, one name.
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => choose(event.target.files?.[0])}
        />
        <Button ref={chooser} size="sm" disabled={pending} aria-describedby={hintId} onClick={() => input.current?.click()}>
          {file ? "Choose another file" : "Choose file"}
        </Button>
      </fieldset>
      {error && <ErrorState message={error.message} requestId={error.requestId} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="primary" pending={pending} pendingLabel="Uploading…" onClick={() => void upload()}>
          Upload and continue
        </Button>
      </div>
    </section>
  );
}

const IGNORE = "";

/**
 * The default-owner choices of an Owner or Admin (BR-DAT-005): every active member, the caller first. A convenience
 * only: the server checks the choice.
 */
function useDefaultOwners(workspaceId: string) {
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const me = membership.data;
  return useMemo(() => {
    const active = (members.data?.pages ?? []).flatMap((page) => page.data).filter((member) => member.status === "ACTIVE");
    const label = (member: (typeof active)[number]) => `${member.name}${member.membershipId === me?.membershipId ? " (you)" : ""} · ${roleLabel[member.role]}`;
    const self = active.find((member) => member.membershipId === me?.membershipId);
    const others = active
      .filter((member) => member.membershipId !== me?.membershipId)
      .map((member) => ({ value: member.membershipId, label: label(member) }))
      .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
    return { me, ready: Boolean(me && members.data), selfLabel: self ? label(self) : "You", others };
  }, [me, members.data]);
}

/** The required fields and groups (BR-DAT-004) the chosen mapping still lacks, as sentences. */
function missingOf(job: ImportJob, chosen: ReadonlyMap<number, string>) {
  const mapped = new Set(chosen.values());
  const missing = job.fields.filter((field) => field.required && !mapped.has(field.key)).map((field) => `Map a column to ${field.label}.`);
  for (const group of job.groups) if (!group.fields.some((field) => mapped.has(field))) missing.push(group.message);
  return missing;
}

/** Step 2: each column of the file with an example and the field it fills (BR-DAT-004), then the owner options. */
function MappingStep({ job, back, onChecked }: { job: ImportJob; back: string; onChecked: () => void }) {
  const workspaceId = useWorkspaceId();
  const remember = useRememberJob(workspaceId);
  const owners = useDefaultOwners(workspaceId);
  const me = owners.me;
  const managesAll = me?.role === "OWNER" || me?.role === "ADMIN";
  const start = job.mapping ?? job.suggestedMapping;
  const suggested = useMemo(() => new Map(job.suggestedMapping.columns.map((column) => [column.index, column.field])), [job]);
  const [chosen, setChosen] = useState<Map<number, string>>(
    () => new Map(start.columns.flatMap((column) => (column.field ? [[column.index, column.field] as const] : []))),
  );
  const [defaultOwner, setDefaultOwner] = useState(job.mapping?.defaultOwnerMembershipId ?? "");
  const [createCompanies, setCreateCompanies] = useState(job.mapping?.createMissingCompanies ?? false);
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [failure, setFailure] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const [pending, setPending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [cancelError, setCancelError] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const isMine = me?.membershipId === job.createdBy.membershipId;
  const missing = missingOf(job, chosen);
  const fieldLabel = new Map(job.fields.map((field) => [field.key, field.label]));
  const counts = new Map<string, number>();
  for (const field of chosen.values()) counts.set(field, (counts.get(field) ?? 0) + 1);

  const columns = useMemo(() => job.headers.map((header, index) => ({ id: `${job.id}:${index}`, index, name: header || `Column ${index + 1}` })), [job]);

  const example = (index: number) =>
    job.sampleRows
      .map((row) => row[index]?.trim() ?? "")
      .filter(Boolean)
      .slice(0, 2)
      .join(" · ");
  const pick = (index: number, field: string) => {
    setFailure(null);
    setErrors({});
    setChosen((current) => {
      const next = new Map(current);
      if (field === IGNORE) next.delete(index);
      else next.set(index, field);
      return next;
    });
  };

  const save = async () => {
    setFailure(null);
    const duplicates = Object.fromEntries(
      [...chosen].filter(([, field]) => (counts.get(field) ?? 0) > 1).map(([index, field]) => [index, `${fieldLabel.get(field)} is mapped to more than one column.`]),
    );
    setErrors(duplicates);
    if (Object.keys(duplicates).length > 0 || missing.length > 0) {
      setFailure({ message: missing.length > 0 ? "Map the required fields before you continue." : "A field can take only one column." });
      return;
    }
    setPending(true);
    try {
      const columns: ImportColumn[] = job.headers.map((_, index) => ({ index, field: chosen.get(index) ?? null }));
      const mapped = await dataTransferApi.saveMapping(workspaceId, job.id, {
        expectedVersion: job.version,
        columns,
        defaultOwnerMembershipId: defaultOwner || null,
        ...(job.entity === "CONTACT" && managesAll ? { createMissingCompanies: createCompanies } : {}),
      });
      remember(mapped);
      // BR-DAT-008: the dry run starts at once; the review step follows its progress.
      remember(await dataTransferApi.validateImport(workspaceId, job.id, mapped.version));
      onChecked();
    } catch (error) {
      setFailure({ message: importFailure(error), requestId: failureReference(error) });
    } finally {
      setPending(false);
    }
  };
  const cancel = async () => {
    setCancelPending(true);
    setCancelError(null);
    try {
      remember(await dataTransferApi.cancelImport(workspaceId, job.id, job.version));
      setCancelling(false);
    } catch (error) {
      setCancelError({ message: importFailure(error), requestId: failureReference(error) });
    } finally {
      setCancelPending(false);
    }
  };

  const options = job.fields.map((field) => ({ value: field.key, label: field.label }));
  const requiredNames = [
    ...job.fields.filter((field) => field.required).map((field) => field.label.toLowerCase()),
    ...job.groups.map((group) => group.fields.map((key) => fieldLabel.get(key)?.toLowerCase() ?? key).join(" or ")),
  ].join(", and ");

  return (
    <section className="grid min-w-0 gap-5" aria-labelledby="map-heading">
      <h2 id="map-heading" className="sr-only">
        Map columns
      </h2>
      <div className="min-w-0 overflow-x-auto rounded-control border border-border-subtle">
        <table className="w-full border-collapse text-left text-sm max-md:block">
          <thead className="bg-surface-subtle text-xs text-ink-subtle max-md:sr-only">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Column in your file
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Example
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Folio field
              </th>
            </tr>
          </thead>
          <tbody className="max-md:block">
            {columns.map(({ id, index, name }) => {
              const value = chosen.get(index) ?? IGNORE;
              const isSuggested = value !== IGNORE && suggested.get(index) === value;
              return (
                <tr key={id} className="border-t border-border-subtle align-top max-md:grid max-md:gap-2 max-md:px-3 max-md:py-3">
                  <th scope="row" className="px-3 py-2 font-medium max-md:p-0 [overflow-wrap:anywhere]">
                    {name}
                  </th>
                  <td className="px-3 py-2 text-ink-muted max-md:p-0 [overflow-wrap:anywhere]">
                    <span className="text-ink-subtle md:hidden">Example: </span>
                    {example(index) || <span className="text-ink-subtle">Empty in the first rows</span>}
                  </td>
                  <td className="px-3 py-2 max-md:p-0 md:w-80">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 grow">
                        <SelectField
                          id={`map-${index}`}
                          label={`Folio field for ${name}`}
                          hideLabel
                          value={value}
                          emptyLabel="Don’t import"
                          options={options}
                          onValueChange={(field) => pick(index, field)}
                          error={errors[index]}
                          disabled={pending}
                        />
                      </div>
                      {isSuggested && (
                        <Badge tone="info" className="mt-2 shrink-0">
                          Suggested
                        </Badge>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {managesAll ? (
          <SelectField
            id="import-default-owner"
            label="Owner when the file has none"
            value={defaultOwner}
            emptyLabel={owners.selfLabel}
            options={owners.others}
            onValueChange={setDefaultOwner}
            hint="Rows without an Owner column value get this owner."
            disabled={pending || !owners.ready}
          />
        ) : (
          <p className="m-0 flex items-start gap-2 text-sm text-ink-muted">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            Rows without an owner in the file will be owned by you.
          </p>
        )}
      </div>
      {job.entity === "CONTACT" && managesAll && (
        <div className="flex items-start gap-2">
          <Checkbox id="import-create-companies" checked={createCompanies} onCheckedChange={(state) => setCreateCompanies(state === true)} disabled={pending} className="mt-0.5" />
          <label htmlFor="import-create-companies" className="text-sm">
            Create companies that don’t exist yet (otherwise the contact is imported without a company)
          </label>
        </div>
      )}

      <div aria-live="polite" className="grid gap-3">
        {missing.length === 0 ? (
          <p className="m-0 flex items-start gap-2 rounded-control bg-success-tint px-4 py-3 text-sm text-ink">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            Required fields are mapped: {requiredNames}.
          </p>
        ) : (
          <div className="grid gap-1 rounded-control bg-warning-tint px-4 py-3 text-sm text-ink">
            <p className="m-0 font-medium">Still to map</p>
            <ul className="m-0 grid gap-0.5 pl-5">
              {missing.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
        )}
        {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" asChild>
          <Link href={back}>Leave for now</Link>
        </Button>
        {(isMine || managesAll) && (
          <Button variant="ghost" onClick={() => setCancelling(true)} disabled={pending}>
            Cancel import
          </Button>
        )}
        {isMine && (
          <Button variant="primary" pending={pending} pendingLabel="Starting the check…" onClick={() => void save()}>
            Check rows
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={cancelling}
        onOpenChange={(open) => {
          if (!cancelPending) setCancelling(open);
          if (!open) setCancelError(null);
        }}
        title="Cancel this import?"
        description={`Nothing from ${job.fileName} will be imported. You can upload the file again later.`}
        confirmLabel="Cancel import"
        pendingLabel="Cancelling…"
        pending={cancelPending}
        error={cancelError}
        onConfirm={() => void cancel()}
      />
    </section>
  );
}

/** A determinate progress bar with its label; `value` of `max` rows. */
function Progress({ label, value, max }: { label: string; value: number; max: number }) {
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={`${value.toLocaleString("en")} of ${max.toLocaleString("en")} rows`}
      className="h-2 w-full overflow-hidden rounded-full bg-surface-muted"
    >
      <div className="h-full rounded-full bg-action transition-[width] duration-(--motion-base) motion-reduce:transition-none" style={{ width: `${percent}%` }} />
    </div>
  );
}

function Metric({ label, value, foot }: { label: string; value: number; foot: string }) {
  return (
    <div className="grid min-w-0 gap-1 rounded-control border border-border-subtle bg-surface p-4">
      <span className="text-meta text-ink-muted">{label}</span>
      <span className="text-2xl font-semibold tabular-nums">{value.toLocaleString("en")}</span>
      <span className="text-meta text-ink-muted">{foot}</span>
    </div>
  );
}

/** Whether a running import waits because the plan no longer includes its records (BR-OPS-029). */
function useWaits(job: ImportJob) {
  const membership = useMembership(useWorkspaceId());
  return Boolean(membership.data && !membership.data.modules.includes(entityLabels[job.entity].module));
}

const waitsFor = (entity: ImportEntity) => `Your plan doesn’t include ${entityLabels[entity].plural} now, so this import waits. It continues by itself when a plan includes them again.`;

/** Step 3, Review: the dry run's progress, then its counts and the rows that will not be imported. */
function ReviewStep({ job, onRemap }: { job: ImportJob; onRemap: () => void }) {
  const workspaceId = useWorkspaceId();
  const remember = useRememberJob(workspaceId);
  const issues = useImportIssues(workspaceId, job);
  const waits = useWaits(job);
  const labels = entityLabels[job.entity];
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ message: string; requestId?: string | undefined } | null>(null);

  if (job.status === "VALIDATING") {
    return (
      <section className={panel} aria-labelledby="checking-heading">
        <h2 id="checking-heading" className="m-0 text-base font-semibold">
          Checking {job.rowCount.toLocaleString("en")} rows
        </h2>
        <Progress label="Rows checked" value={job.processedCount} max={job.rowCount} />
        <p className="m-0 text-sm text-ink-muted" aria-live="polite">
          {job.processedCount.toLocaleString("en")} of {job.rowCount.toLocaleString("en")} checked. Nothing is created yet. {waits ? waitsFor(job.entity) : "You can leave this page; the check continues."}
        </p>
      </section>
    );
  }

  const start = async () => {
    setPending(true);
    setFailure(null);
    try {
      remember(await dataTransferApi.commitImport(workspaceId, job.id, job.version));
    } catch (error) {
      setFailure({ message: importFailure(error), requestId: failureReference(error) });
      setPending(false);
    }
  };
  const notImported = job.errorCount + job.duplicateCount;
  return (
    <section className="grid min-w-0 gap-5" aria-labelledby="review-heading">
      <h2 id="review-heading" className="sr-only">
        Review
      </h2>
      <div className="grid gap-3 md:grid-cols-3">
        <Metric label="Ready" value={job.readyCount} foot={`Will become ${labels.plural}`} />
        <Metric label="Already in Folio" value={job.duplicateCount} foot="Skipped, nothing changed" />
        <Metric label="Errors" value={job.errorCount} foot="Fix in the file and import again" />
      </div>
      {notImported > 0 && (
        <div className="grid min-w-0 gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="issues-heading" className="m-0 text-base font-semibold">
              Rows that won’t be imported
            </h3>
            <Button asChild size="sm" variant="ghost">
              <a href={dataTransferApi.issuesHref(workspaceId, job.id)} download>
                <Download aria-hidden="true" />
                Download these rows
              </a>
            </Button>
          </div>
          {failureScope(issues) === "load" ? (
            <ErrorState message={importFailure(issues.error)} requestId={failureReference(issues.error)} onRetry={() => void issues.refetch()} />
          ) : !issues.data ? (
            <div className="grid gap-2" aria-busy="true">
              <LoadingStatus label="Loading the rows" />
              {times(3).map((place) => (
                <Skeleton key={place} className="h-9 rounded-control" />
              ))}
            </div>
          ) : (
            <div className="min-w-0 overflow-x-auto rounded-control border border-border-subtle">
              <table className="w-full border-collapse text-left text-sm" aria-labelledby="issues-heading">
                <thead className="bg-surface-subtle text-xs text-ink-subtle">
                  <tr>
                    <th scope="col" className="w-20 px-3 py-2 font-medium">
                      Row
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Reason
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {issues.data.rows.map((row) => (
                    <tr key={row.rowNo} className="border-t border-border-subtle align-top">
                      <td className="px-3 py-2 tabular-nums">{row.rowNo}</td>
                      <td className="px-3 py-2 [overflow-wrap:anywhere]">
                        {row.verdict === "DUPLICATE" && <Badge tone="neutral" className="mr-2">Duplicate</Badge>}
                        {row.reason}
                        {row.duplicateOfId && (
                          <>
                            {" "}
                            <Link href={`/w/${workspaceId}/${labels.list}/${row.duplicateOfId}`}>Open the existing record</Link>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {issues.data.more && <p className="m-0 border-t border-border-subtle px-3 py-2 text-meta text-ink-muted">Showing the first rows. Download the file for all of them.</p>}
            </div>
          )}
        </div>
      )}
      {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onRemap} disabled={pending}>
          Back to mapping
        </Button>
        {job.readyCount > 0 ? (
          <Button variant="primary" pending={pending} pendingLabel="Starting…" onClick={() => void start()}>
            Import {job.readyCount.toLocaleString("en")} {job.readyCount === 1 ? labels.singular : labels.plural}
          </Button>
        ) : (
          <p className="m-0 self-center text-sm text-ink-muted">No row is ready. Fix the file and upload it again.</p>
        )}
      </div>
    </section>
  );
}

const failures: Record<string, string> = {
  IMPORTER_INACTIVE: "The import stopped because the member who started it was deactivated.",
  INTERRUPTED: "The import stopped before it finished. Nothing was created twice; resume it to import the rest.",
};

/** Step 4: the import's progress, then its result, or why it stopped and how to resume. */
function ImportStep({ job, back }: { job: ImportJob; back: string }) {
  const workspaceId = useWorkspaceId();
  const waits = useWaits(job);
  const remember = useRememberJob(workspaceId);
  const labels = entityLabels[job.entity];
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const resume = async () => {
    setPending(true);
    setFailure(null);
    try {
      remember(await dataTransferApi.commitImport(workspaceId, job.id, job.version));
    } catch (error) {
      setFailure({ message: importFailure(error), requestId: failureReference(error) });
    } finally {
      setPending(false);
    }
  };
  if (job.status === "COMMITTING") {
    return (
      <section className={panel} aria-labelledby="importing-heading">
        <h2 id="importing-heading" className="m-0 text-base font-semibold">
          Importing {job.readyCount.toLocaleString("en")} {labels.plural}
        </h2>
        <Progress label="Rows imported" value={job.processedCount} max={job.readyCount} />
        <p className="m-0 text-sm text-ink-muted" aria-live="polite">
          {job.processedCount.toLocaleString("en")} of {job.readyCount.toLocaleString("en")} done. {waits ? waitsFor(job.entity) : "You can leave this page; the import continues."}
        </p>
      </section>
    );
  }
  const notImported = job.errorCount + job.duplicateCount;
  return (
    <section className={panel} aria-labelledby="result-heading">
      {job.status === "FAILED" ? (
        <>
          <h2 id="result-heading" className="m-0 flex items-center gap-2 text-base font-semibold">
            <TriangleAlert className="size-5 text-warning" aria-hidden="true" />
            The import stopped
          </h2>
          <p className="m-0 text-sm">{failures[job.failureCode ?? ""] ?? failures.INTERRUPTED}</p>
          <p className="m-0 text-sm text-ink-muted">
            {job.createdCount.toLocaleString("en")} of {job.readyCount.toLocaleString("en")} {labels.plural} were created before it stopped.
          </p>
        </>
      ) : (
        <>
          <h2 id="result-heading" className="m-0 flex items-center gap-2 text-base font-semibold">
            <CircleCheck className="size-5 text-success" aria-hidden="true" />
            Imported {job.createdCount.toLocaleString("en")} {labels.plural}
          </h2>
          <p className="m-0 text-sm text-ink-muted">
            {notImported === 0
              ? "Every row was imported."
              : `${job.duplicateCount.toLocaleString("en")} skipped because they are already in Folio, ${job.errorCount.toLocaleString("en")} with errors.`}
          </p>
        </>
      )}
      {failure && <ErrorState message={failure.message} requestId={failure.requestId} />}
      <div className="flex flex-wrap gap-2">
        {job.status === "FAILED" && job.failureCode !== "IMPORTER_INACTIVE" && (
          <Button variant="primary" pending={pending} pendingLabel="Resuming…" onClick={() => void resume()}>
            Resume import
          </Button>
        )}
        {job.status === "COMPLETED" && (
          <Button asChild variant="primary">
            <Link href={back}>Go to {labels.plural}</Link>
          </Button>
        )}
        {notImported > 0 && !job.cellsPurgedAt && (
          <Button asChild variant="ghost">
            <a href={dataTransferApi.issuesHref(workspaceId, job.id)} download>
              <Download aria-hidden="true" />
              Download rows not imported
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}

/** Step 2 before the job's first answer: the table of columns and the owner field, in their final places. */
function MappingSkeleton() {
  return (
    <div className="grid min-w-0 gap-5" aria-busy="true">
      <LoadingStatus label="Loading the import" />
      <div className="grid gap-0 overflow-hidden rounded-control border border-border-subtle" aria-hidden="true">
        <div className="bg-surface-subtle px-3 py-2">
          <TextSkeleton line="h-4" className="w-40" />
        </div>
        {times(5).map((place) => (
          <div key={place} className="grid grid-cols-1 gap-2 border-t border-border-subtle px-3 py-3 md:grid-cols-[1fr_1fr_20rem] md:items-center">
            <TextSkeleton line="h-4" className="w-28" />
            <TextSkeleton line="h-4" className="w-36" />
            <Skeleton className="h-(--control-height) w-full rounded-control" />
          </div>
        ))}
      </div>
      <div className="flex justify-end gap-2" aria-hidden="true">
        <ButtonSkeleton />
        <ButtonSkeleton primary className="w-32" />
      </div>
    </div>
  );
}

