"use client";
import { exportLimits } from "@folio/contracts/data-transfer";
import { Download } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { fieldsOf } from "../analytics/public";
import { failureReference } from "../tenancy/public";
import { dataTransferApi, type ExportEntity } from "./api";
import { importFailure } from "./labels";
import { useExportsChanged } from "./queries";
import { saveFile } from "./save-file";

const entities = [
  { entity: "CONTACT", noun: "contacts" },
  { entity: "COMPANY", noun: "companies" },
  { entity: "LEAD", noun: "leads" },
  { entity: "DEAL", noun: "deals" },
] as const satisfies ReadonlyArray<{ entity: ExportEntity; noun: string }>;

/**
 * Whole lists as files, archived records included, for an Owner whose workspace is suspended: the lists they would
 * otherwise export from are closed.
 */
export function ExportEverything({ workspaceId }: { workspaceId: string }) {
  const changed = useExportsChanged(workspaceId);
  const [pending, setPending] = useState<ExportEntity | null>(null);
  const [done, setDone] = useState("");
  const [failed, setFailed] = useState<{ choice: (typeof entities)[number]; cause: unknown } | null>(null);

  const start = async (choice: (typeof entities)[number]) => {
    setPending(choice.entity);
    setFailed(null);
    setDone("");
    try {
      const fields = await fieldsOf(workspaceId, choice.noun);
      const columns = fields.slice(0, exportLimits.columns).map((field) => field.key);
      const result = await dataTransferApi.createExport(workspaceId, choice.entity, { filter: "", q: "", archived: "all", sort: null }, columns);
      changed();
      if (result.kind === "file") saveFile(result.blob, result.fileName);
      const cut = fields.length > columns.length ? ` It has the first ${columns.length} of ${fields.length} fields.` : "";
      setDone(`${result.kind === "file" ? `${result.fileName} downloaded.` : `We’re preparing your ${choice.noun}. The file appears below when it’s ready.`}${cut}`);
    } catch (cause) {
      setFailed({ choice, cause });
    } finally {
      setPending(null);
    }
  };

  return (
    <section aria-labelledby="export-everything" className="grid gap-3 rounded-surface border border-border-subtle bg-surface p-5">
      <div>
        <h2 id="export-everything" className="m-0 text-base font-semibold text-ink">
          Export your data
        </h2>
        <p className="mt-1 mb-0 text-sm text-ink-muted">Every record with its fields, archived ones included, as one CSV file for each kind.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {entities.map((choice) => (
          <Button key={choice.entity} pending={pending === choice.entity} pendingLabel="Preparing…" disabled={pending !== null && pending !== choice.entity} onClick={() => void start(choice)}>
            <Download aria-hidden="true" />
            Export {choice.noun}
          </Button>
        ))}
      </div>
      <p role="status" className="m-0 text-sm text-ink empty:hidden">
        {done}
      </p>
      {failed && <ErrorState message={importFailure(failed.cause)} requestId={failureReference(failed.cause)} onRetry={() => void start(failed.choice)} />}
    </section>
  );
}
