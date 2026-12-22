"use client";
import { Check, ChevronLeft, CircleCheck, FileUp, Info } from "lucide-react";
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
import { entityLabels, fileSize, importEntities, importFailure, isImportEntity, maxBytes } from "./labels";
import { useImportJob, useRememberJob } from "./queries";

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
 * The import wizard at `/w/{workspaceId}/imports/new` (Data transfer §J): upload a CSV, then map its columns. The job's
 * ID is in the address (`?job=`), so leaving and coming back resumes at the job's step.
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
  const entity: ImportEntity = job.data?.entity ?? (isImportEntity(asked) ? asked : "LEAD");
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
  return (
    <div className="grid min-w-0 gap-6">
      {header}
      {scope === "refresh" && <RefreshFailure requestId={failureReference(job.error)} onRetry={() => void job.refetch()} />}
      <Steps current={1} />
      {job.data.status === "CANCELLED" ? (
        <section className={panel} aria-labelledby="import-cancelled">
          <h2 id="import-cancelled" className="m-0 text-base font-semibold">
            This import was cancelled
          </h2>
          <p className="m-0 text-sm text-ink-muted">Nothing from {job.data.fileName} was imported. Its rows are deleted after 7 days.</p>
          <div>
            <Button asChild variant="primary">
              <Link href={`${pathname}?entity=${job.data.entity}`}>Start a new import</Link>
            </Button>
          </div>
        </section>
      ) : (
        <MappingStep key={job.data.id} job={job.data} back={back} />
      )}
    </div>
  );
}

/** Step 1: what to import, and the file. The file is checked by the server; only its size is checked here first. */
function UploadStep({ entity, onEntity, onUploaded }: { entity: ImportEntity; onEntity: (entity: ImportEntity) => void; onUploaded: (job: ImportJob) => void }) {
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
        {importEntities.map((option) => (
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
function MappingStep({ job, back }: { job: ImportJob; back: string }) {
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
  const [saved, setSaved] = useState(false);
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
    setSaved(false);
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
      const next = await dataTransferApi.saveMapping(workspaceId, job.id, {
        expectedVersion: job.version,
        columns,
        defaultOwnerMembershipId: defaultOwner || null,
        ...(job.entity === "CONTACT" && managesAll ? { createMissingCompanies: createCompanies } : {}),
      });
      remember(next);
      setSaved(true);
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
            onValueChange={(next) => {
              setSaved(false);
              setDefaultOwner(next);
            }}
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
          <Checkbox id="import-create-companies" checked={createCompanies} onCheckedChange={(state) => {
              setSaved(false);
              setCreateCompanies(state === true);
            }} disabled={pending} className="mt-0.5" />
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
        {saved && (
          <p className="m-0 flex items-start gap-2 rounded-control bg-success-tint px-4 py-3 text-sm text-ink">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            Mapping saved. Checking the rows is the next step.
          </p>
        )}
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
          <Button variant="primary" pending={pending} pendingLabel="Saving…" onClick={() => void save()}>
            Save mapping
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

