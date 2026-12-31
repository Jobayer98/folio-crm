"use client";
import { exportLimits } from "@folio/contracts/data-transfer";
import { Download } from "lucide-react";
import Link from "next/link";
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
  { entity: "CONTACT", noun: "contacts", module: "contacts" },
  { entity: "COMPANY", noun: "companies", module: "contacts" },
  { entity: "LEAD", noun: "leads", module: "leads" },
  { entity: "DEAL", noun: "deals", module: "deals" },
] as const satisfies ReadonlyArray<{ entity: ExportEntity; noun: string; module: string }>;

/** The lists of these modules that can be exported, such as "deals", and whether that is all the modules have. */
export function exportsOf(modules: readonly string[]) {
  return { nouns: entities.filter(({ module }) => modules.includes(module)).map(({ noun }) => noun), all: modules.every((key) => entities.some(({ module }) => module === key)) };
}

/** A button for each whole list, archived records included; only the lists of `modules` where they are given. */
export function ExportLists({ workspaceId, modules }: { workspaceId: string; modules?: readonly string[] }) {
  const changed = useExportsChanged(workspaceId);
  const [pending, setPending] = useState<ExportEntity | null>(null);
  const [done, setDone] = useState<{ text: string; stored: boolean } | null>(null);
  const [failed, setFailed] = useState<{ choice: (typeof entities)[number]; cause: unknown } | null>(null);

  const start = async (choice: (typeof entities)[number]) => {
    setPending(choice.entity);
    setFailed(null);
    setDone(null);
    try {
      const fields = await fieldsOf(workspaceId, choice.noun);
      const columns = fields.slice(0, exportLimits.columns).map((field) => field.key);
      const result = await dataTransferApi.createExport(workspaceId, choice.entity, { filter: "", q: "", archived: "all", sort: null }, columns);
      changed();
      if (result.kind === "file") saveFile(result.blob, result.fileName);
      const cut = fields.length > columns.length ? ` It has the first ${columns.length} of ${fields.length} fields.` : "";
      const stored = result.kind === "job";
      setDone({ stored, text: `${stored ? `We’re preparing your ${choice.noun}. The file appears ${modules ? "under Exports" : "below"} when it’s ready.` : `${result.fileName} downloaded.`}${cut}` });
    } catch (cause) {
      setFailed({ choice, cause });
    } finally {
      setPending(null);
    }
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {entities.filter(({ module }) => !modules || modules.includes(module)).map((choice) => (
          <Button key={choice.entity} pending={pending === choice.entity} pendingLabel="Preparing…" disabled={pending !== null && pending !== choice.entity} onClick={() => void start(choice)}>
            <Download aria-hidden="true" />
            Export {choice.noun}
          </Button>
        ))}
      </div>
      <p role="status" className="m-0 text-sm text-ink empty:hidden">
        {done?.text}
        {done?.stored && modules && (
          <>
            {" "}
            <Link href={`/w/${workspaceId}/exports`}>Open Exports</Link>
          </>
        )}
      </p>
      {failed && <ErrorState message={importFailure(failed.cause)} requestId={failureReference(failed.cause)} onRetry={() => void start(failed.choice)} />}
    </>
  );
}

/** Every list, for an Owner whose workspace is suspended: the lists they would otherwise export from are closed. */
export function ExportEverything({ workspaceId }: { workspaceId: string }) {
  return (
    <section aria-labelledby="export-everything" className="grid gap-3 rounded-surface border border-border-subtle bg-surface p-5">
      <div>
        <h2 id="export-everything" className="m-0 text-base font-semibold text-ink">
          Export your data
        </h2>
        <p className="mt-1 mb-0 text-sm text-ink-muted">Every record with its fields, archived ones included, as one CSV file for each kind.</p>
      </div>
      <ExportLists workspaceId={workspaceId} />
    </section>
  );
}
