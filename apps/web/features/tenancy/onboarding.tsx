"use client";
import { callingCode } from "@folio/contracts/customers";
import { createWorkspaceInput } from "@folio/contracts/tenancy";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { ComboboxField } from "../../components/shared/combobox-field";
import { SubmitButton } from "../../components/shared/submit-button";
import { usePlatform } from "../../lib/platform-context";
import { AuthLayout, SetupSteps } from "../auth/public";
import { ApiFailure, failureMessage } from "./api";
import {
  browserRegion,
  browserTimeZone,
  currencies,
  regions,
  suggestedCurrency,
  timeZones,
} from "./options";
import { useCreateWorkspace, useWorkspaces } from "./queries";
import { useSession } from "./session";

interface Values {
  name: string;
  currency: string;
  timezone: string;
  defaultPhoneRegion: string;
}
const fields = ["name", "currency", "timezone", "defaultPhoneRegion"] as const;

/**
 * Create a workspace and become its Owner. The server provisions the workspace, the Owner membership and its audit
 * entry in one transaction; retries reuse one Idempotency-Key, so a repeated submit cannot create a second workspace.
 * Locale suggestions are applied (time zone, phone country) or offered (currency, which locks with the first deal) and
 * can always be changed.
 */
export function Onboarding({ onFirstWorkspace }: { onFirstWorkspace: (workspace: { id: string; name: string }) => void }) {
  const router = useRouter();
  const { identity, signOut } = useSession();
  const workspaces = useWorkspaces();
  const { registration, defaultTimezone } = usePlatform();
  const create = useCreateWorkspace();
  const key = useRef<string>(crypto.randomUUID());
  const [failure, setFailure] = useState<ApiFailure | Error | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [currencyHint, setCurrencyHint] = useState<string | null>(null);
  const options = useMemo(
    // Calling codes are added here, not in options.ts, which tenancy/public.ts re-exports: the phone library then
    // loads with this page only, not with every page that uses Tenancy's public interface.
    () => ({
      currencies: currencies(),
      zones: timeZones(),
      regions: regions().map((option) => ({ ...option, detail: callingCode(option.value) })),
    }),
    [],
  );
  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    watch,
    clearErrors,
    formState: { errors },
  } = useForm<Values>({ defaultValues: { name: "", currency: "", timezone: defaultTimezone, defaultPhoneRegion: "" } });

  // Browser suggestions are applied after mount so server and client render the same markup.
  useEffect(() => {
    setValue("timezone", browserTimeZone(defaultTimezone));
    const region = browserRegion();
    setValue("defaultPhoneRegion", region ?? "");
    setCurrencyHint(suggestedCurrency(region));
  }, [setValue, defaultTimezone]);

  const hasWorkspaces = (workspaces.data?.length ?? 0) > 0;
  const firstWorkspace = workspaces.data?.length === 0;
  const currency = watch("currency");
  const suggestion = currencyHint && !currency ? options.currencies.find((o) => o.value === currencyHint) : undefined;
  const submit = handleSubmit((values) => {
    setFailure(null);
    const parsed = createWorkspaceInput.safeParse({
      ...values,
      defaultPhoneRegion: values.defaultPhoneRegion || null,
    });
    if (!parsed.success) {
      parsed.error.issues.forEach((issue, index) => {
        const field = fields.find((name) => name === issue.path[0]);
        if (field) setError(field, { message: issue.message }, { shouldFocus: index === 0 });
      });
      return;
    }
    create.mutate(
      { input: parsed.data, key: key.current },
      {
        onSuccess: (workspace) => {
          // Setup steps follow the first workspace only; someone adding another goes straight into it.
          if (firstWorkspace) {
            onFirstWorkspace({ id: workspace.id, name: workspace.name });
            return;
          }
          setCreated(workspace.name);
          router.replace(`/w/${workspace.id}`);
        },
        onError: (error) => {
          if (error instanceof ApiFailure) {
            if (error.code === "IDEMPOTENCY_CONFLICT") key.current = crypto.randomUUID();
            for (const [field, message] of Object.entries(error.details)) {
              const known = fields.find((name) => name === field);
              if (known) setError(known, { message });
            }
          }
          setFailure(error);
        },
      },
    );
  });

  if (created)
    return (
      <AuthLayout>
        <div className="auth-actions">
          <p role="status">Workspace created. Opening {created}…</p>
          <div className="auth-loading" aria-hidden="true">
            <span />
          </div>
        </div>
      </AuthLayout>
    );

  const account = (
    <p className="mt-8 mb-0 text-sm text-ink-muted [overflow-wrap:anywhere]">
      Signed in as {identity.email}.{" "}
      <button
        type="button"
        className="cursor-pointer border-0 bg-transparent p-0 font-sans text-sm font-semibold text-action underline underline-offset-2 hover:text-action-hover"
        onClick={() => void signOut().catch(() => setFailure(new Error("Could not sign out.")))}
      >
        Sign out
      </button>
    </p>
  );
  if (registration !== "OPEN")
    return (
      <AuthLayout>
        <h1>New workspaces are closed</h1>
        <p className="auth-intro">You can work in every workspace you are invited to. Ask its owner for an invitation, and open the link in the email.</p>
        {failure && <ErrorState message={failureMessage(failure)} />}
        {hasWorkspaces && <Link href="/workspaces">Back to your workspaces</Link>}
        {account}
      </AuthLayout>
    );

  return (
    <AuthLayout>
      {firstWorkspace && <SetupSteps step={1} label="workspace" />}
      <h1>Create your workspace</h1>
      <p className="auth-intro">
        Your team&apos;s customers, deals and activity stay private to this workspace. You will be its Owner.
      </p>
      <form noValidate onSubmit={submit}>
        <p className="m-0 text-sm text-ink-muted">Fields marked * are required.</p>
        {failure && (
          <ErrorState
            message={failureMessage(failure)}
            requestId={failure instanceof ApiFailure ? failure.requestId : undefined}
          />
        )}
        <FormField
          id="workspace-name"
          label="Workspace name"
          autoComplete="organization"
          maxLength={400}
          required
          placeholder="e.g. Northwind Studio"
          hint="Usually your business or team name."
          {...register("name")}
          error={errors.name?.message}
        />
        <Controller
          control={control}
          name="currency"
          render={({ field }) => (
            <ComboboxField
              id="workspace-currency"
              label="Currency"
              required
              value={field.value}
              onChange={field.onChange}
              options={options.currencies}
              placeholder="Choose a currency"
              searchPlaceholder="Search code or name"
              emptyText="No currency matches."
              hint="Used for deal amounts and reports. You can change it until the first deal is created."
              error={errors.currency?.message}
            />
          )}
        />
        {suggestion && (
          <p className="onboarding-suggestion">
            <span>Suggested from your browser settings: {suggestion.label}.</span>{" "}
            <button
              type="button"
              className="auth-link-button"
              onClick={() => {
                setValue("currency", suggestion.value, { shouldDirty: true });
                clearErrors("currency");
              }}
            >
              Use {suggestion.value}
            </button>
          </p>
        )}
        <Controller
          control={control}
          name="timezone"
          render={({ field }) => (
            <ComboboxField
              id="workspace-timezone"
              label="Time zone"
              required
              value={field.value}
              onChange={field.onChange}
              options={options.zones}
              searchPlaceholder="Search city or offset"
              emptyText="No time zone matches."
              hint="Used for due dates, reminders and reports."
              error={errors.timezone?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="defaultPhoneRegion"
          render={({ field }) => (
            <ComboboxField
              id="workspace-region"
              label="Default phone country (optional)"
              value={field.value}
              onChange={field.onChange}
              options={[{ value: "", label: "No default" }, ...options.regions]}
              searchPlaceholder="Search country or code"
              emptyText="No country matches."
              hint="Used when a phone number is entered without a country code."
              error={errors.defaultPhoneRegion?.message}
            />
          )}
        />
        <SubmitButton pending={create.isPending} pendingLabel="Creating workspace…" pendingStatus="Creating your workspace…">
          Create workspace
        </SubmitButton>
        {hasWorkspaces && <Link href="/workspaces">Back to your workspaces</Link>}
      </form>
      {account}
    </AuthLayout>
  );
}
