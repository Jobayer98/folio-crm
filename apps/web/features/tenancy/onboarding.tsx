"use client";
import { createWorkspaceInput } from "@folio/contracts/tenancy";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { AuthLayout } from "../auth/public";
import { ApiFailure, failureMessage } from "./api";
import { browserRegion, browserTimeZone, currencies, regions, timeZones } from "./options";
import { useCreateWorkspace, useWorkspaces } from "./queries";
import { useSession } from "./session";

interface Values {
  name: string;
  currency: string;
  timezone: string;
  defaultPhoneRegion: string;
}
const fields = ["name", "currency", "timezone", "defaultPhoneRegion"] as const;

/** WF-01 step 2–4: create a workspace and become its Owner. Retries reuse one Idempotency-Key (W3). */
export function Onboarding() {
  const router = useRouter();
  const { identity, signOut } = useSession();
  const workspaces = useWorkspaces();
  const create = useCreateWorkspace();
  const key = useRef<string>(crypto.randomUUID());
  const [failure, setFailure] = useState<ApiFailure | Error | null>(null);
  const options = useMemo(() => ({ currencies: currencies(), zones: timeZones(), regions: regions() }), []);
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors },
  } = useForm<Values>({ defaultValues: { name: "", currency: "", timezone: "UTC", defaultPhoneRegion: "" } });

  // Browser suggestions are applied after mount so server and client render the same markup.
  useEffect(() => {
    setValue("timezone", browserTimeZone());
    setValue("defaultPhoneRegion", browserRegion() ?? "");
  }, [setValue]);

  const hasWorkspaces = (workspaces.data?.length ?? 0) > 0;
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
        onSuccess: (workspace) => router.replace(`/w/${workspace.id}`),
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

  return (
    <AuthLayout mode="onboarding">
      <h1>Create your workspace</h1>
      <p className="auth-intro">
        Your team&apos;s customers, deals and activity stay private to this workspace. You will be its Owner.
      </p>
      <form noValidate onSubmit={submit}>
        {failure && (
          <p role="alert" className="m-0">
            {failureMessage(failure)}
          </p>
        )}
        <FormField
          id="workspace-name"
          label="Workspace name"
          autoComplete="organization"
          maxLength={400}
          required
          hint="Usually your business name. Up to 200 characters."
          {...register("name")}
          error={errors.name?.message}
        />
        <SelectField
          id="workspace-currency"
          label="Currency"
          emptyLabel="Choose a currency"
          options={options.currencies}
          hint="Used for deal amounts. It can change until the first deal is created."
          required
          {...register("currency")}
          error={errors.currency?.message}
        />
        <SelectField
          id="workspace-timezone"
          label="Time zone"
          options={options.zones}
          hint="Due dates and reports follow this time zone."
          required
          {...register("timezone")}
          error={errors.timezone?.message}
        />
        <SelectField
          id="workspace-region"
          label="Default phone country (optional)"
          emptyLabel="No default"
          options={options.regions}
          hint="Suggested when someone enters a phone number without a country code."
          {...register("defaultPhoneRegion")}
          error={errors.defaultPhoneRegion?.message}
        />
        <button className="primary-action" type="submit" disabled={create.isPending}>
          {create.isPending ? "Creating workspace…" : "Create workspace"}
        </button>
        {hasWorkspaces && <Link href="/workspaces">Back to your workspaces</Link>}
      </form>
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
    </AuthLayout>
  );
}
