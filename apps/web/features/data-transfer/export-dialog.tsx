"use client";
import { ArrowDown, ArrowUp, CircleCheck, Download } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Skeleton } from "../../components/ui/skeleton";
import { times } from "../../components/shared/skeletons";
import { useFields } from "../analytics/public";
import { failureReference } from "../tenancy/public";
import { dataTransferApi, type ExportEntity, type ExportedList } from "./api";
import { importFailure } from "./labels";
import { useExportsChanged } from "./queries";

const lists = { LEAD: "leads", CONTACT: "contacts", COMPANY: "companies", DEAL: "deals" } as const;
/** Rows up to which the file downloads at once (BR-DAT-012); more are prepared in the background. */
const STREAM_ROWS = 5_000;

interface ExportButtonProps {
  workspaceId: string;
  entity: ExportEntity;
  permissions: readonly string[] | undefined;
  list: ExportedList;
  /** Visible matches of the list as shown. */
  total: number | undefined;
  /** Field keys the list shows, in order; the dialog starts with these chosen. */
  shown: readonly string[];
  viewName?: string | undefined;
  onDone: (message: string) => void;
}

/** A list's "Export" action, for members who hold `data.export` (Data transfer §J). */
export function ExportButton(props: ExportButtonProps) {
  const [open, setOpen] = useState(false);
  if (!props.permissions?.includes("data.export")) return null;
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={props.total === undefined}>
        <Download aria-hidden="true" />
        Export
      </Button>
      {open && <ExportDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Saves a file the browser already holds, under the server's name. */
function save(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function ExportDialog({ workspaceId, entity, list, total = 0, shown, viewName, onDone, onClose }: ExportButtonProps & { onClose: () => void }) {
  const noun = lists[entity];
  const fields = useFields(workspaceId, noun, true);
  const changed = useExportsChanged(workspaceId);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ message: string; requestId?: string | undefined } | null>(null);
  const [prepared, setPrepared] = useState(false);

  const available = fields.data ?? [];
  const keys = available.map((field) => field.key);
  // The list's own columns first, in its order, then every other field the member may show.
  const initial = [...shown.filter((key) => keys.includes(key)), ...keys.filter((key) => !shown.includes(key))];
  const ordered = order ?? initial;
  const picked = chosen ?? shown.filter((key) => keys.includes(key));
  const label = (key: string) => available.find((field) => field.key === key)?.label ?? key;
  const large = total > STREAM_ROWS;

  const move = (key: string, by: -1 | 1) => {
    const next = [...ordered];
    const from = next.indexOf(key);
    const to = from + by;
    if (from < 0 || to < 0 || to >= next.length) return;
    [next[from], next[to]] = [next[to] as string, next[from] as string];
    setOrder(next);
  };
  const toggle = (key: string, on: boolean) => {
    setProblem(null);
    setChosen(on ? [...picked, key] : picked.filter((item) => item !== key));
  };

  const start = async () => {
    const columns = ordered.filter((key) => picked.includes(key));
    if (columns.length === 0) {
      setProblem({ message: "Choose at least one column." });
      return;
    }
    setPending(true);
    setProblem(null);
    try {
      const result = await dataTransferApi.createExport(workspaceId, entity, list, columns);
      changed();
      if (result.kind === "file") {
        save(result.blob, result.fileName);
        onDone(`${result.fileName} downloaded.`);
        onClose();
        return;
      }
      setPrepared(true);
    } catch (error) {
      setProblem({ message: importFailure(error), requestId: failureReference(error) });
    } finally {
      setPending(false);
    }
  };

  const count = `${total.toLocaleString("en")} ${total === 1 ? noun.replace(/ies$/, "y").replace(/s$/, "") : noun}`;
  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent
        title={`Export ${noun}`}
        description={`The list as it is now: ${viewName ? `the view ${viewName}, ` : ""}${count} you can see.`}
      >
        {prepared ? (
          <div className="grid gap-4" role="status">
            <p className="m-0 flex items-start gap-2 text-sm">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              We’re preparing the file. It appears under Exports when it’s ready, and only you can download it.
            </p>
            <DialogFooter>
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
              <Button asChild variant="primary">
                <Link href={`/w/${workspaceId}/exports`}>Go to exports</Link>
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" disabled={pending}>
              <legend className="mb-1 p-0 text-meta font-medium text-ink">Columns</legend>
              <p id="export-columns-hint" className="m-0 text-meta text-ink-muted">
                Only fields you can see. Move a column up or down to change its place in the file.
              </p>
              {fields.isError ? (
                <ErrorState message={importFailure(fields.error)} requestId={failureReference(fields.error)} onRetry={() => void fields.refetch()} />
              ) : !fields.data ? (
                <div className="grid gap-2" aria-busy="true">
                  <LoadingStatus label="Loading the columns" />
                  {times(5).map((place) => (
                    <Skeleton key={place} className="h-8 rounded-control" />
                  ))}
                </div>
              ) : (
                <ul className="m-0 grid max-h-72 list-none gap-1 overflow-y-auto p-0" aria-describedby="export-columns-hint">
                  {ordered.map((key, index) => {
                    const on = picked.includes(key);
                    return (
                      <li key={key} className="flex min-h-9 items-center gap-2 rounded-control px-1 hover:bg-surface-subtle">
                        <Checkbox id={`export-${key}`} checked={on} onCheckedChange={(checked) => toggle(key, checked === true)} />
                        <label htmlFor={`export-${key}`} className="min-w-0 flex-1 cursor-pointer text-sm [overflow-wrap:anywhere]">
                          {label(key)}
                        </label>
                        <Button type="button" size="icon" variant="ghost" aria-label={`Move ${label(key)} up`} disabled={index === 0} onClick={() => move(key, -1)}>
                          <ArrowUp aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          aria-label={`Move ${label(key)} down`}
                          disabled={index === ordered.length - 1}
                          onClick={() => move(key, 1)}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </fieldset>
            <p className="m-0 rounded-control bg-info-tint px-3 py-2 text-meta text-ink">
              {large ? "More than 5,000 rows: we’ll prepare the file and tell you where to find it. " : ""}
              The export is recorded in the audit log with this filter and the number of rows. Cells that look like spreadsheet formulas are made safe.
            </p>
            {problem && <ErrorState message={problem.message} requestId={problem.requestId} />}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={pending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={pending} pendingLabel="Preparing…" disabled={!fields.data}>
                {large ? "Prepare file" : "Download CSV"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
