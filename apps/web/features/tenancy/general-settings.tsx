"use client";
import { updateWorkspaceInput } from "@folio/contracts/tenancy";
import { Info } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { PageHeader } from "../../components/shared/page-header";
import { ComboboxField } from "../../components/shared/combobox-field";
import { Toast } from "../../components/shared/toast";
import { Button } from "../../components/ui/button";
import { ApiFailure, failureMessage, failureReference, failureScope, type Workspace } from "./api";
import { useWorkspaceId } from "./app-shell";
import { MfaPolicySettings } from "./mfa-policy";
import { currencies, regions, timeZones } from "./options";
import { useMembership, useUpdateWorkspace, useWorkspaceSettings } from "./queries";
import { ButtonSkeleton, FieldSkeleton, TextSkeleton } from "../../components/shared/skeletons";

interface Values {
  name: string;
  currency: string;
  timezone: string;
  defaultPhoneRegion: string;
}
const fields = ["name", "currency", "timezone", "defaultPhoneRegion"] as const;
const toValues = (w: Workspace): Values => ({
  name: w.name,
  currency: w.currency,
  timezone: w.timezone,
  defaultPhoneRegion: w.defaultPhoneRegion ?? "",
});

/** Settings → General: all members read; Owner and Admin edit; currency fixed once locked. */
export function GeneralSettings({ storage }: { storage?: ReactNode }) {
  const workspaceId = useWorkspaceId();
  const settings = useWorkspaceSettings(workspaceId);
  const membership = useMembership(workspaceId);

  const scope = failureScope(settings);
  if (scope === "load") {
    return (
      <ErrorState
        message={failureMessage(settings.error)}
        requestId={settings.error instanceof ApiFailure ? settings.error.requestId : undefined}
        onRetry={() => void settings.refetch()}
      />
    );
  }
  return (
    <div className="grid max-w-content gap-8">
      <PageHeader level={2} title="General" description="Name, currency, time zone and phone defaults for this workspace." />
      {scope === "refresh" && <RefreshFailure requestId={failureReference(settings.error)} onRetry={() => void settings.refetch()} />}
      {settings.data && membership.data ? (
        <SettingsForm
          workspace={settings.data}
          canEdit={membership.data.permissions.includes("workspace.settings.update")}
          reload={() => void settings.refetch()}
        />
      ) : (
        <div aria-busy="true">
          <LoadingStatus label="Loading settings" />
          <GeneralFieldsSkeleton />
        </div>
      )}
      {membership.data?.permissions.includes("workspace.mfa.manage") && <MfaPolicySettings workspaceId={workspaceId} />}
      {membership.data?.permissions.includes("workspace.settings.update") && storage}
    </div>
  );
}

function SettingsForm({ workspace, canEdit, reload }: { workspace: Workspace; canEdit: boolean; reload: () => void }) {
  const update = useUpdateWorkspace(workspace.id);
  const [failure, setFailure] = useState<unknown>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const options = useMemo(() => ({ currencies: currencies(), zones: timeZones(), regions: regions() }), []);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    watch,
    formState: { errors, isDirty, dirtyFields },
  } = useForm<Values>({ defaultValues: toValues(workspace) });

  // New server data (after a save or a conflict reload) replaces the form values.
  useEffect(() => reset(toValues(workspace)), [workspace, reset]);

  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  const name = watch("name");
  const length = Array.from(name ?? "").length;
  const locked = workspace.currencyLocked;

  const submit = handleSubmit((values) => {
    setFailure(null);
    setToast(null);
    const changes: Record<string, unknown> = { expectedVersion: workspace.version };
    if (dirtyFields.name) changes.name = values.name;
    if (dirtyFields.currency) changes.currency = values.currency;
    if (dirtyFields.timezone) changes.timezone = values.timezone;
    if (dirtyFields.defaultPhoneRegion) changes.defaultPhoneRegion = values.defaultPhoneRegion || null;
    const parsed = updateWorkspaceInput.safeParse(changes);
    if (!parsed.success) {
      parsed.error.issues.forEach((issue, index) => {
        const field = fields.find((f) => f === issue.path[0]);
        if (field) setError(field, { message: issue.message }, { shouldFocus: index === 0 });
      });
      return;
    }
    update.mutate(parsed.data, {
      onSuccess: () => setToast("Settings saved."),
      onError: (error) => {
        setFailure(error);
        if (error instanceof ApiFailure) {
          if (error.code === "VERSION_CONFLICT" || error.code === "CURRENCY_LOCKED") reload();
          for (const [field, message] of Object.entries(error.details)) {
            const known = fields.find((f) => f === field);
            if (known) setError(known, { message });
          }
        }
      },
    });
  });

  return (
    <form noValidate onSubmit={submit} className="grid gap-6" aria-labelledby="general-title">
      <h2 id="general-title" className="sr-only">
        General
      </h2>
      {canEdit && <p className="m-0 text-sm text-ink-muted">Fields marked * are required.</p>}
      {!canEdit && (
        <p className="m-0 flex items-start gap-2 rounded-control border border-border-subtle bg-surface-subtle p-3 text-sm text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Only Owners and Admins can change these settings.
        </p>
      )}
      {failure !== null && (
        <ErrorState
          tone={failure instanceof ApiFailure && failure.status === 409 ? "warning" : "danger"}
          message={failureMessage(failure)}
          requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
        />
      )}
      <fieldset disabled={!canEdit || update.isPending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
        <FormField
          id="settings-name"
          label="Workspace name"
          required
          maxLength={400}
          hint={length > 180 ? `${length} of 200 characters` : undefined}
          {...register("name")}
          error={errors.name?.message}
        />
        <Controller
          control={control}
          name="currency"
          render={({ field }) => (
            <ComboboxField
              id="settings-currency"
              label="Currency"
              required
              value={field.value}
              onChange={field.onChange}
              options={options.currencies}
              searchPlaceholder="Search code or name"
              emptyText="No currency matches."
              disabled={locked || !canEdit || update.isPending}
              hint={
                locked
                  ? "Locked because deals already use this currency."
                  : "Used for deal amounts. It can change until the first deal is created."
              }
              error={errors.currency?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="timezone"
          render={({ field }) => (
            <ComboboxField
              id="settings-timezone"
              label="Time zone"
              required
              value={field.value}
              onChange={field.onChange}
              options={options.zones}
              searchPlaceholder="Search city or offset"
              emptyText="No time zone matches."
              disabled={!canEdit || update.isPending}
              hint="Due dates and reports follow this time zone."
              error={errors.timezone?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="defaultPhoneRegion"
          render={({ field }) => (
            <ComboboxField
              id="settings-region"
              label="Default phone country"
              value={field.value}
              onChange={field.onChange}
              options={[{ value: "", label: "No default" }, ...options.regions]}
              searchPlaceholder="Search countries"
              emptyText="No country matches."
              disabled={!canEdit || update.isPending}
              hint="Suggested when someone enters a phone number without a country code."
              error={errors.defaultPhoneRegion?.message}
            />
          )}
        />
      </fieldset>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-5">
          <Button type="submit" variant="primary" pending={update.isPending} pendingLabel="Saving…" disabled={!isDirty}>
            Save changes
          </Button>
          {isDirty && !update.isPending && (
            <Button
              onClick={() => {
                reset(toValues(workspace));
                setFailure(null);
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

/** The settings form before the workspace's values arrive. */
export function GeneralFieldsSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-6">
      <TextSkeleton className="w-48" />
      <FieldSkeleton label="Workspace name" required />
      <FieldSkeleton label="Currency" required kind="select" hint />
      <FieldSkeleton label="Time zone" required kind="select" hint />
      <FieldSkeleton label="Default phone country" kind="select" hint />
      <div className="border-t border-border-subtle pt-5">
        <ButtonSkeleton primary className="w-32" />
      </div>
    </div>
  );
}
