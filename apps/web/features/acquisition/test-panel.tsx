"use client";
import type { MappingRule } from "@folio/contracts/acquisition";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { ApiFailure, failureReference, useWorkspaceId } from "../tenancy/public";
import { acquisitionApi, type MappingTestResult } from "./api";
import { captureFailure, leadRows, mappingIssueText, targetLabel } from "./labels";

const SAMPLE_BYTES = 64 * 1024;
const order: string[] = leadRows.map((row) => row.target);
const example = '{ "name": "Jordan Ellis", "email": "jordan@example.com", "utm_campaign": "spring" }';

/** Reads the pasted body as a JSON object, or says why it cannot be used. */
function readSample(text: string): { sample: Record<string, unknown> } | { error: string } {
  if (!text.trim()) return { error: "Paste an example request body." };
  if (new TextEncoder().encode(text).length > SAMPLE_BYTES) return { error: "Use an example of up to 64 KiB." };
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return { sample: value as Record<string, unknown> };
  } catch {
    // Reported below in words.
  }
  return { error: `Paste a JSON object, such as ${example}` };
}

/**
 * Runs rules against a pasted example (`testCaptureMapping`). Nothing is saved and no lead is created; the server says
 * what the lead would be, field by field.
 */
export function TestPanel({ sourceId, rules, ownerName }: { sourceId: string; rules: MappingRule[]; ownerName: string | null }) {
  const workspaceId = useWorkspaceId();
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [result, setResult] = useState<MappingTestResult | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const run = async () => {
    const read = readSample(text);
    if ("error" in read) {
      setFieldError(read.error);
      setResult(null);
      return;
    }
    setFieldError(undefined);
    setFailure(null);
    setPending(true);
    try {
      setResult(await acquisitionApi.test(workspaceId, sourceId, { rules, sample: read.sample }));
    } catch (error) {
      setResult(null);
      if (error instanceof ApiFailure && error.details.sample) setFieldError(error.details.sample);
      else setFailure(error);
    } finally {
      setPending(false);
    }
  };
  const describedBy = fieldError ? "capture-sample-error" : "capture-sample-hint";
  return (
    <div className="grid min-w-0 gap-4">
      <div className="grid gap-1.5">
        <label htmlFor="capture-sample" className="label-required text-meta font-medium text-ink">
          Example body (JSON)
        </label>
        <Textarea
          id="capture-sample"
          rows={6}
          className="font-mono text-xs"
          value={text}
          spellCheck={false}
          placeholder={example}
          aria-invalid={Boolean(fieldError)}
          aria-describedby={describedBy}
          onChange={(event) => setText(event.target.value)}
        />
        {fieldError ? (
          <span id="capture-sample-error" role="alert" className="text-sm text-danger">
            {fieldError}
          </span>
        ) : (
          <span id="capture-sample-hint" className="text-sm text-ink-muted">
            Nothing is saved and no lead is created.
          </span>
        )}
      </div>
      <div>
        <Button variant="primary" pending={pending} pendingLabel="Testing…" onClick={() => void run()}>
          Run test
        </Button>
      </div>
      {failure !== null && <ErrorState message={captureFailure(failure)} requestId={failureReference(failure)} />}
      {result && <TestResult result={result} ownerName={ownerName} />}
    </div>
  );
}

function TestResult({ result, ownerName }: { result: MappingTestResult; ownerName: string | null }) {
  const { attribution, ...lead } = result.fields as Record<string, unknown> & { attribution?: Record<string, string> };
  const rows = [
    // In the mapping dialog's order, not the order the server happened to fill them.
    ...order.filter((target) => lead[target] !== undefined).map((target) => [targetLabel(target), String(lead[target])] as const),
    ["Owner", ownerName ?? "Nobody (unassigned)"] as const,
    ...Object.entries(attribution ?? {}).map(([name, value]) => [targetLabel(`attribution.${name}`), value] as const),
  ];
  const created = result.errors.length === 0;
  return (
    <section aria-labelledby="capture-result-title" className="grid min-w-0 gap-3" aria-live="polite">
      <div role="status" className={`flex items-start gap-2 rounded-control px-3 py-2 ${created ? "bg-success-tint" : "bg-danger-tint"}`}>
        {created ? (
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
        ) : (
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
        )}
        <h3 id="capture-result-title" className="m-0 text-sm font-medium text-ink">
          {created ? "A lead would be created" : "No lead would be created"}
        </h3>
      </div>
      {result.errors.length > 0 && <Issues title="Why" issues={result.errors} />}
      <dl className="m-0 grid gap-x-6 gap-y-3 md:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-subtle">{label}</dt>
            <dd className="m-0 mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {result.warnings.length > 0 && <Issues title="Worth checking" issues={result.warnings} />}
    </section>
  );
}

function Issues({ title, issues }: { title: string; issues: { target: string; code: string }[] }) {
  return (
    <div className="grid gap-1">
      <h4 className="m-0 text-meta font-medium text-ink">{title}</h4>
      <ul className="m-0 grid gap-1 pl-5 text-sm text-ink">
        {issues.map((issue) => (
          <li key={`${issue.target}-${issue.code}`}>
            {targetLabel(issue.target)}: {mappingIssueText(issue.code)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The saved mapping's test, from the Lead capture section. */
export function TestDialog({
  sourceId,
  rules,
  ownerName,
  open,
  onOpenChange,
}: {
  sourceId: string;
  rules: MappingRule[];
  ownerName: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Test the mapping"
        description="Paste an example request body to see the lead it would create."
        className="w-[min(40rem,calc(100vw-2rem))]"
      >
        {/* Remounted on each opening, so an earlier example and result are gone. */}
        {open && <TestPanel sourceId={sourceId} rules={rules} ownerName={ownerName} />}
        <DialogFooter>
          <DialogClose asChild>
            <Button>Close</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
