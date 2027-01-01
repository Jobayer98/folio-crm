"use client";
import { createInvitationInput, type InvitationRole, type WorkspaceRole } from "@folio/contracts/tenancy";
import { useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { SelectField } from "../../components/shared/select-field";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage, tenancyApi, type Invitation, failureReference, failureScope } from "./api";
import { roleLabel } from "./labels";
import { useInvitations, useTenancyCommand } from "./queries";
import { BadgeSkeleton, ButtonSkeleton, TextSkeleton, times, widthAt } from "../../components/shared/skeletons";

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Settings → Invitations, a section of Members for Owner and Admin: pending list, Resend, Revoke. */
export function InvitationsSection({
  workspaceId,
  callerRole,
  onDone,
}: {
  workspaceId: string;
  callerRole: WorkspaceRole;
  onDone: (message: string) => void;
}) {
  const invitations = useInvitations(workspaceId, true);
  const rows = invitations.data?.pages.flatMap((page) => page.data) ?? [];
  return (
    <section aria-labelledby="invitations-title" className="grid min-w-0 gap-3">
      <div className="grid gap-1">
        <h2 id="invitations-title" className="m-0 text-base font-semibold">
          Pending invitations
        </h2>
        <p className="m-0 text-sm text-ink-muted">Links expire after 7 days. Resending sends a new link and the old one stops working.</p>
      </div>
      {failureScope(invitations) === "refresh" && (
        <RefreshFailure requestId={failureReference(invitations.error)} onRetry={() => void invitations.refetch()} />
      )}
      {failureScope(invitations) === "load" ? (
        <ErrorState
          message={failureMessage(invitations.error)}
          requestId={invitations.error instanceof ApiFailure ? invitations.error.requestId : undefined}
          onRetry={() => void invitations.refetch()}
        />
      ) : !invitations.data ? (
        <div className="grid gap-2" aria-busy="true">
          <LoadingStatus label="Loading invitations" />
          <InvitationRowsSkeleton />
        </div>
      ) : rows.length === 0 ? (
        <p className="m-0 rounded-surface border border-border-subtle bg-surface px-4 py-6 text-center text-sm text-ink-muted">
          No pending invitations. Use “Invite member” to add someone.
        </p>
      ) : (
        <ul className="m-0 grid list-none divide-y divide-border-subtle rounded-surface border border-border-subtle bg-surface p-0">
          {rows.map((invitation) => (
            <InvitationRow
              key={invitation.invitationId}
              invitation={invitation}
              workspaceId={workspaceId}
              // Resending an Admin invitation is inviting as Admin: Owner only (BR-TEN-014).
              canResend={invitation.role !== "ADMIN" || callerRole === "OWNER"}
              onDone={onDone}
            />
          ))}
        </ul>
      )}
      {invitations.hasNextPage && (
        <div>
          <Button size="sm" pending={invitations.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void invitations.fetchNextPage()}>
            Show more invitations
          </Button>
        </div>
      )}
    </section>
  );
}

function InvitationRow({
  invitation,
  workspaceId,
  canResend,
  onDone,
}: {
  invitation: Invitation;
  workspaceId: string;
  canResend: boolean;
  onDone: (message: string) => void;
}) {
  const [revoking, setRevoking] = useState(false);
  const resend = useTenancyCommand(workspaceId, () => tenancyApi.resendInvitation(workspaceId, invitation.invitationId), [
    "invitations",
  ]);
  const revoke = useTenancyCommand(workspaceId, () => tenancyApi.revokeInvitation(workspaceId, invitation.invitationId), [
    "invitations",
  ]);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="grid min-w-0 flex-1 basis-60 gap-0.5">
        <span className="font-medium text-ink [overflow-wrap:anywhere]">{invitation.email}</span>
        <span className="text-xs text-ink-muted [overflow-wrap:anywhere]">
          Invited by {invitation.invitedByName} ·{" "}
          {invitation.expired ? "Expired" : `Expires ${day.format(new Date(invitation.expiresAt))}`}
        </span>
        {resend.error && (
          <span role="alert" className="text-xs">
            {failureMessage(resend.error)}
          </span>
        )}
      </div>
      <Badge>{roleLabel[invitation.role]}</Badge>
      {invitation.expired && <Badge tone="warning">Expired</Badge>}
      <div className="flex gap-2">
        {canResend && (
          <Button
            size="sm"
            pending={resend.isPending}
            pendingLabel="Sending…"
            aria-label={`Resend invitation to ${invitation.email}`}
            onClick={() => resend.mutate(undefined, { onSuccess: () => onDone(`A new link was sent to ${invitation.email}.`) })}
          >
            Resend
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-danger hover:text-danger"
          aria-label={`Revoke invitation to ${invitation.email}`}
          onClick={() => setRevoking(true)}
        >
          Revoke
        </Button>
      </div>
      <ConfirmDialog
        open={revoking}
        onOpenChange={setRevoking}
        title="Revoke this invitation?"
        description={<>The link sent to {invitation.email} stops working. You can invite them again later.</>}
        confirmLabel="Revoke invitation"
        pendingLabel="Revoking…"
        pending={revoke.isPending}
        error={
          revoke.error
            ? { message: failureMessage(revoke.error), requestId: revoke.error instanceof ApiFailure ? revoke.error.requestId : undefined }
            : null
        }
        onConfirm={() => {
          // The row unmounts once the list refetches, so the result is taken from the promise, not from mutate's callbacks.
          revoke.mutateAsync(undefined).then(
            () => {
              setRevoking(false);
              onDone(`The invitation to ${invitation.email} was revoked.`);
            },
            () => {},
          );
        }}
      />
    </li>
  );
}

/** Invite form: Owners offer Admin, Manager and Rep; Admins offer Manager and Rep (BR-TEN-014). */
export function InviteDialog({
  open,
  onOpenChange,
  workspaceId,
  callerRole,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  callerRole: WorkspaceRole;
  onDone: (message: string) => void;
}) {
  const roles: InvitationRole[] = callerRole === "OWNER" ? ["ADMIN", "MANAGER", "REP"] : ["MANAGER", "REP"];
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InvitationRole>("REP");
  const [fieldError, setFieldError] = useState<string | undefined>();
  const send = useTenancyCommand(
    workspaceId,
    (input: { email: string; role: InvitationRole }) => tenancyApi.createInvitation(workspaceId, input),
    ["invitations"],
  );
  const close = (next: boolean) => {
    if (send.isPending) return;
    onOpenChange(next);
    if (!next) {
      setEmail("");
      setRole("REP");
      setFieldError(undefined);
      send.reset();
    }
  };
  const generalError = send.error && !(send.error instanceof ApiFailure && send.error.code === "ALREADY_MEMBER") ? send.error : null;
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title="Invite a member" description="They get an email with a link to join. It expires in 7 days.">
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            setFieldError(undefined);
            const parsed = createInvitationInput.safeParse({ email, role });
            if (!parsed.success) {
              setFieldError(parsed.error.issues.find((issue) => issue.path[0] === "email")?.message);
              return;
            }
            send.mutate(parsed.data, {
              onSuccess: (invitation) => {
                onDone(`Invitation sent to ${invitation.email}.`);
                close(false);
              },
              onError: (error) => {
                if (error instanceof ApiFailure) {
                  if (error.code === "ALREADY_MEMBER") setFieldError("This person is already a member.");
                  else if (error.details.email) setFieldError(error.details.email);
                }
              },
            });
          }}
        >
          <FormField
            id="invite-email"
            label="Email"
            required
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            error={fieldError}
            disabled={send.isPending}
          />
          <SelectField
            id="invite-role"
            label="Role"
            required
            value={role}
            disabled={send.isPending}
            onValueChange={(value) => setRole(value as InvitationRole)}
            options={roles.map((value) => ({ value, label: roleLabel[value] }))}
            hint={callerRole === "OWNER" ? "Owners are appointed by promoting an existing member." : "Only Owners can invite Admins."}
          />
          {generalError && (
            <ErrorState
              message={failureMessage(generalError)}
              requestId={generalError instanceof ApiFailure ? generalError.requestId : undefined}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={send.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={send.isPending} pendingLabel="Sending…">
              Send invitation
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Two pending invitations: address and expiry, role, and the two actions. */
export function InvitationRowsSkeleton() {
  return (
    <div aria-hidden="true" className="grid divide-y divide-border-subtle rounded-surface border border-border-subtle bg-surface">
      {times(2).map((row) => (
        <div key={row} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <div className="grid min-w-0 flex-1 basis-60 gap-0.5">
            <TextSkeleton className={widthAt(row)} />
            <TextSkeleton line="h-4" className="w-52" />
          </div>
          <BadgeSkeleton />
          <div className="flex gap-2">
            <ButtonSkeleton small className="w-20" />
            <ButtonSkeleton small className="w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}
