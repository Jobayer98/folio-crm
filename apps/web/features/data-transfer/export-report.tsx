"use client";
import { teamReportColumnsFor } from "@folio/contracts/reports";
import { Download } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { failureReference } from "../tenancy/public";
import { dataTransferApi, type ExportedReport } from "./api";
import { importFailure } from "./labels";
import { useExportsChanged } from "./queries";
import { saveFile } from "./save-file";

/** Downloads the team report as it is shown, with every column the member may read; for holders of `data.export`. */
export function TeamReportExportButton({ workspaceId, permissions, report }: { workspaceId: string; permissions: readonly string[]; report: ExportedReport }) {
  const changed = useExportsChanged(workspaceId);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState("");
  const [failed, setFailed] = useState<unknown>(null);
  if (!permissions.includes("data.export")) return null;
  const start = async () => {
    setPending(true);
    setDone("");
    setFailed(null);
    try {
      const columns = teamReportColumnsFor((permission) => permissions.includes(permission)).map(({ key }) => key);
      const result = await dataTransferApi.exportTeamReport(workspaceId, report, columns);
      changed();
      if (result.kind === "file") saveFile(result.blob, result.fileName);
      setDone(result.kind === "file" ? `${result.fileName} downloaded.` : "We’re preparing the file. It appears under Exports when it’s ready.");
    } catch (cause) {
      setFailed(cause);
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      <Button pending={pending} pendingLabel="Preparing…" onClick={() => void start()}>
        <Download aria-hidden="true" />
        Export CSV
      </Button>
      <p role="status" className="m-0 self-center text-sm text-ink-muted empty:hidden">
        {done}
      </p>
      {failed !== null && (
        <div className="w-full">
          <ErrorState message={importFailure(failed)} requestId={failureReference(failed)} onRetry={() => void start()} />
        </div>
      )}
    </>
  );
}
