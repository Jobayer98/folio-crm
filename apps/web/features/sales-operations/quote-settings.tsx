"use client";
import { quotePrefix } from "@folio/contracts/sales-operations";
import { Info } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { ButtonSkeleton, FieldSkeleton } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId } from "../tenancy/public";
import type { QuoteSettings as Settings } from "./api";
import { useQuoteSettings, useUpdateQuoteSettings } from "./queries";
import { quoteFailure } from "./quote-labels";

export const quoteSettingsHeader = { title: "Quotes", description: "How the quotes of this workspace are numbered." };

/** Settings → Quotes: every member reads it; Owners and Admins change the prefix. */
export function QuoteSettings() {
  const workspaceId = useWorkspaceId();
  const settings = useQuoteSettings(workspaceId);
  const membership = useMembership(workspaceId);
  const scope = failureScope(settings);
  return (
    <div className="grid max-w-content gap-8">
      <PageHeader level={2} {...quoteSettingsHeader} />
      {scope === "refresh" && <RefreshFailure requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />}
      {scope === "load" ? (
        <ErrorState message={failureMessage(settings.error)} requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />
      ) : settings.data && membership.data ? (
        <PrefixForm workspaceId={workspaceId} settings={settings.data} canEdit={membership.data.permissions.includes("workspace.settings.update")} />
      ) : (
        <div aria-busy="true">
          <LoadingStatus label="Loading settings" />
          <QuoteSettingsSkeleton />
        </div>
      )}
    </div>
  );
}

function PrefixForm({ workspaceId, settings, canEdit }: { workspaceId: string; settings: Settings; canEdit: boolean }) {
  const [prefix, setPrefix] = useState(settings.prefix);
  const [checked, setChecked] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const update = useUpdateQuoteSettings(workspaceId);
  useEffect(() => setPrefix(settings.prefix), [settings.prefix]);
  const result = quotePrefix.safeParse(prefix);
  const dirty = prefix !== settings.prefix;
  const failure = quoteFailure(update.error);
  // The number is the prefix in force followed by the year and the place; only the prefix is the member's to choose.
  const next = `${result.success ? result.data : settings.prefix}${settings.nextNumber.slice(settings.prefix.length)}`;
  return (
    <form
      noValidate
      aria-label="Quote numbers"
      className="grid gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (!result.success) return document.getElementById("quote-prefix")?.focus();
        update.mutate(result.data, { onSuccess: () => setToast("Settings saved.") });
      }}
    >
      {!canEdit && (
        <p className="m-0 flex items-start gap-2 rounded-control border border-border-subtle bg-surface-subtle p-3 text-sm text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Only Owners and Admins can change these settings.
        </p>
      )}
      {failure && <ErrorState tone={failure.tone} message={failure.message} requestId={failure.requestId} />}
      <fieldset disabled={!canEdit || update.isPending} className="m-0 grid min-w-0 gap-2 border-0 p-0">
        <FormField
          id="quote-prefix"
          label="Number prefix"
          required
          autoComplete="off"
          spellCheck={false}
          maxLength={20}
          value={prefix}
          onChange={(event) => setPrefix(event.target.value)}
          hint="The count starts again at 1 every year. Quotes you already have keep their number."
          error={checked && !result.success ? result.error.issues[0]?.message : undefined}
        />
      </fieldset>
      <p className="m-0 text-sm text-ink [overflow-wrap:anywhere]" aria-live="polite">
        The next quote gets <strong className="font-semibold">{next}</strong>.
      </p>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-5">
          <Button type="submit" variant="primary" pending={update.isPending} pendingLabel="Saving…" disabled={!dirty}>
            Save changes
          </Button>
          {dirty && !update.isPending && (
            <Button
              onClick={() => {
                setPrefix(settings.prefix);
                setChecked(false);
                update.reset();
              }}
            >
              Discard
            </Button>
          )}
        </div>
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </form>
  );
}

export function QuoteSettingsSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-6">
      <FieldSkeleton label="Number prefix" required hint />
      <div className="border-t border-border-subtle pt-5">
        <ButtonSkeleton primary className="w-32" />
      </div>
    </div>
  );
}
