"use client";
import { requestErasureInput } from "@folio/contracts/tenancy";
import { TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { ButtonSkeleton, FieldSkeleton } from "../../components/shared/skeletons";
import { Button } from "../../components/ui/button";
import { useKeepFocus } from "../../lib/focus";
import { ApiFailure, failureMessage, failureScope } from "./api";
import { useWorkspaceId } from "./app-shell";
import { useErasure, useMembership, useWorkspaceSettings } from "./queries";

interface Values {
  password: string;
  confirmName: string;
}

/**
 * Settings → Erase workspace, Owner only. The server re-checks the role, the password and the typed name; this form
 * only keeps the button off until the name matches, so a slip is caught before the request.
 */
export function EraseWorkspace() {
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
  const name = settings.data?.name;
  const isOwner = membership.data?.permissions.includes("workspace.erase");
  return (
    <div className="grid max-w-content gap-8">
      <PageHeader
        level={2}
        title={name ? `Erase ${name}` : "Erase workspace"}
        description="Permanently remove this workspace and everything in it. Only an Owner can do this."
      />
      {name === undefined || membership.data === undefined ? (
        <div aria-busy="true" className="grid gap-6">
          <LoadingStatus label="Loading workspace" />
          <div aria-hidden="true" className="grid gap-6">
            <FieldSkeleton label="Your password" required />
            <FieldSkeleton label="Type the workspace name to confirm" required hint />
            <ButtonSkeleton className="w-40" />
          </div>
        </div>
      ) : isOwner ? (
        <EraseForm workspaceId={workspaceId} name={name} />
      ) : (
        <ErrorState message="Only an Owner can erase this workspace." />
      )}
    </div>
  );
}

function EraseForm({ workspaceId, name }: { workspaceId: string; name: string }) {
  const router = useRouter();
  const { request } = useErasure(workspaceId);
  const [failure, setFailure] = useState<unknown>(null);
  const {
    register,
    handleSubmit,
    setError,
    watch,
    formState: { errors },
  } = useForm<Values>({ defaultValues: { password: "", confirmName: "" } });
  const focusAfter = useKeepFocus(request.isPending);
  const matches = watch("confirmName").trim() === name;

  const submit = handleSubmit((values) => {
    setFailure(null);
    const parsed = requestErasureInput.safeParse(values);
    if (!parsed.success) {
      parsed.error.issues.forEach((issue, index) => {
        const field = issue.path[0];
        if (field === "password" || field === "confirmName") setError(field, { message: issue.message }, { shouldFocus: index === 0 });
      });
      return;
    }
    request.mutate(parsed.data, {
      onSuccess: () => router.replace(`/workspaces/${workspaceId}/erasure`),
      onError: (error) => {
        if (error instanceof ApiFailure && error.code === "CONFIRMATION_MISMATCH") {
          setError("password", { message: "Check your password and the workspace name." });
          focusAfter("erase-password");
          return;
        }
        setFailure(error);
      },
    });
  });

  return (
    <form noValidate onSubmit={submit} className="grid gap-6" aria-label={`Erase ${name}`}>
      <div className="flex items-start gap-3 rounded-control border border-danger bg-danger-tint px-4 py-3 text-ink">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden="true" />
        <div className="grid gap-1">
          <p className="m-0 text-sm font-semibold">Everything in this workspace will be erased</p>
          <p className="m-0 text-sm text-ink-muted">
            Contacts, companies, leads, deals, activities, tasks, members’ access and the audit log. Once erasure starts,
            it cannot be undone.
          </p>
        </div>
      </div>
      <ul className="m-0 grid gap-1.5 pl-5 text-sm text-ink-muted">
        <li>Every member, you included, loses access as soon as you confirm.</li>
        <li>Folio waits before it starts, and emails you the start time. Until then you can cancel from the workspace list.</li>
      </ul>
      {failure !== null && (
        <ErrorState message={failureMessage(failure)} requestId={failure instanceof ApiFailure ? failure.requestId : undefined} />
      )}
      <p className="m-0 text-sm text-ink-muted">Fields marked * are required.</p>
      <fieldset disabled={request.isPending} className="m-0 grid min-w-0 gap-6 border-0 p-0">
        <FormField
          id="erase-password"
          label="Your password"
          type="password"
          required
          autoComplete="current-password"
          maxLength={128}
          {...register("password")}
          error={errors.password?.message}
        />
        <FormField
          id="erase-name"
          label="Type the workspace name to confirm"
          required
          autoComplete="off"
          spellCheck={false}
          maxLength={400}
          hint={`Must match exactly: ${name}`}
          {...register("confirmName")}
          error={errors.confirmName?.message}
        />
      </fieldset>
      <div className="flex flex-wrap items-center gap-3 border-t border-border-subtle pt-5">
        <Button type="submit" variant="danger" pending={request.isPending} pendingLabel="Requesting erasure…" disabled={!matches}>
          Erase workspace
        </Button>
      </div>
    </form>
  );
}
