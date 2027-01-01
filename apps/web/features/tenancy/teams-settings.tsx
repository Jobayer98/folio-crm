"use client";
import { Checkbox } from "../../components/ui/checkbox";
import { teamNameInput } from "@folio/contracts/tenancy";
import { Ellipsis, Plus, Users, X } from "lucide-react";
import { type RefObject, useCallback, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { PageHeader } from "../../components/shared/page-header";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { ApiFailure, failureMessage, tenancyApi, type Member, type Team, failureReference, failureScope } from "./api";
import { useWorkspaceId } from "./app-shell";
import { roleLabel } from "./labels";
import { useMembers, useMembership, useTeams, useTenancyCommand } from "./queries";
import { BadgeSkeleton, ButtonSkeleton, FieldSkeleton, MenuSkeleton, TextSkeleton, shortWidthAt, times } from "../../components/shared/skeletons";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** Settings → Teams: everyone reads; Owner and Admin create, rename, delete and staff teams. */
export function TeamsSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const teams = useTeams(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("teams.manage"));
  const members = useMembers(workspaceId);
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const active = (members.data?.pages.flatMap((page) => page.data) ?? []).filter((m) => m.status === "ACTIVE");
  const empty = teams.data?.length === 0;

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2}
        title="Teams"
        description="Group members under a manager. A team's managers see the records of everyone in it."
        actions={
          canManage && !empty && teams.data ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create team
            </Button>
          ) : undefined
        }
      />
      {failureScope(teams) === "refresh" && (
        <RefreshFailure requestId={failureReference(teams.error)} onRetry={() => void teams.refetch()} />
      )}
      {failureScope(teams) === "load" ? (
        <ErrorState
          message={failureMessage(teams.error)}
          requestId={teams.error instanceof ApiFailure ? teams.error.requestId : undefined}
          onRetry={() => void teams.refetch()}
        />
      ) : !teams.data || !membership.data ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading teams" />
          <TeamsSkeleton />
        </div>
      ) : empty ? (
        <div className="grid justify-items-center gap-3 rounded-surface border border-border-subtle bg-surface px-6 py-12 text-center">
          <Users className="size-8 text-ink-subtle" aria-hidden="true" />
          <h2 className="m-0 text-base font-semibold">No teams yet</h2>
          <p className="m-0 max-w-sm text-sm text-ink-muted">
            {canManage
              ? "Create a team to group members under a manager."
              : "Owners and Admins can create teams. Ask one of them if you need one."}
          </p>
          {canManage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create team
            </Button>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          {teams.data.map((team) => (
            <TeamCard key={team.teamId} team={team} canManage={canManage} active={active} onDone={setToast} />
          ))}
        </div>
      )}
      {canManage && (
        <TeamNameDialog
          open={creating}
          onOpenChange={setCreating}
          title="Create team"
          submitLabel="Create team"
          pendingLabel="Creating…"
          initial=""
          run={(name) => tenancyApi.createTeam(workspaceId, name)}
          onDone={(team) => setToast(`Team “${team.name}” created.`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function TeamCard({
  team,
  canManage,
  active,
  onDone,
}: {
  team: Team;
  canManage: boolean;
  active: Member[];
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [pick, setPick] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const put = useTenancyCommand(
    workspaceId,
    (input: { membershipId: string; isManager: boolean }) =>
      tenancyApi.putTeamMember(workspaceId, team.teamId, input.membershipId, input.isManager),
    ["teams"],
  );
  const remove = useTenancyCommand(
    workspaceId,
    (membershipId: string) => tenancyApi.removeTeamMember(workspaceId, team.teamId, membershipId),
    ["teams"],
  );
  const removeTeam = useTenancyCommand(workspaceId, () => tenancyApi.deleteTeam(workspaceId, team.teamId), ["teams"]);
  const inTeam = new Set(team.members.map((m) => m.membershipId));
  const candidates = active.filter((m) => !inTeam.has(m.membershipId));
  const managers = team.members.filter((m) => m.isManager).map((m) => m.name);
  const busy = put.isPending || remove.isPending;
  const error = put.error ?? remove.error;
  const headingId = `team-${team.teamId}`;

  return (
    <section aria-labelledby={headingId} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <header className="flex items-start gap-3 border-b border-border-subtle px-4 py-3">
        <div className="grid min-w-0 flex-1 gap-0.5">
          <h2 id={headingId} className="m-0 text-base font-semibold [overflow-wrap:anywhere]">
            {team.name}
          </h2>
          <p className="m-0 text-xs text-ink-muted">
            {team.members.length === 1 ? "1 member" : `${team.members.length} members`}
            {managers.length > 0 && ` · Managed by ${managers.join(", ")}`}
          </p>
        </div>
        {canManage && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for team ${team.name}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setDialog("rename")}>Rename…</DropdownMenuItem>
              <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
                Delete…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      {team.members.length === 0 ? (
        <p className="m-0 px-4 py-4 text-sm text-ink-muted">
          {canManage ? "No members yet. Add someone below." : "No members yet."}
        </p>
      ) : (
        <ul className="m-0 list-none divide-y divide-border-subtle p-0">
          {team.members.map((member) => {
            const toggleId = `manager-${team.teamId}-${member.membershipId}`;
            const canFlag = canManage && member.status === "ACTIVE" && member.role === "MANAGER";
            return (
              <li key={member.membershipId} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <span className="min-w-0 flex-1 basis-40 font-medium [overflow-wrap:anywhere]">{member.name}</span>
                <Badge>{roleLabel[member.role]}</Badge>
                {member.status !== "ACTIVE" && <Badge tone="warning">Deactivated</Badge>}
                {canFlag ? (
                  <label htmlFor={toggleId} className="flex cursor-pointer items-center gap-2 text-sm text-ink-muted">
                    <Checkbox
                      id={toggleId}
                      checked={member.isManager}
                      disabled={busy}
                      onCheckedChange={(next) => put.mutate({ membershipId: member.membershipId, isManager: next === true })}
                    />
                    Team manager
                  </label>
                ) : (
                  member.isManager && <Badge tone="accent">Team manager</Badge>
                )}
                {canManage && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    disabled={busy}
                    aria-label={`Remove ${member.name} from ${team.name}`}
                    onClick={() => remove.mutate(member.membershipId)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <div className="px-4 pb-3">
          <ErrorState
            tone={error instanceof ApiFailure && error.status < 500 ? "warning" : "danger"}
            message={failureMessage(error)}
            requestId={error instanceof ApiFailure ? error.requestId : undefined}
          />
        </div>
      )}
      {canManage && (
        <form
          noValidate
          className="flex flex-wrap items-end gap-2 border-t border-border-subtle bg-surface-subtle px-4 py-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (!pick) return;
            put.mutate(
              { membershipId: pick, isManager: false },
              {
                onSuccess: (added) => {
                  setPick("");
                  onDone(`${added.name} added to ${team.name}.`);
                },
              },
            );
          }}
        >
          <ComboboxField
            id={`add-${team.teamId}`}
            label="Add a member"
            required
            className="flex-1 basis-56"
            value={pick}
            onChange={setPick}
            disabled={busy || candidates.length === 0}
            placeholder={candidates.length ? "Choose an active member" : "Every active member is in this team"}
            searchPlaceholder="Search members"
            emptyText="No member matches."
            options={candidates.map((m) => ({ value: m.membershipId, label: m.name, detail: `· ${roleLabel[m.role]}` }))}
          />
          <Button type="submit" disabled={!pick || busy} pending={put.isPending && put.variables?.membershipId === pick} pendingLabel="Adding…">
            Add
          </Button>
        </form>
      )}
      {dialog === "rename" && (
        <TeamNameDialog
          open
          onOpenChange={(open) => !open && setDialog(null)}
          title="Rename team"
          submitLabel="Save name"
          pendingLabel="Saving…"
          initial={team.name}
          returnFocusTo={trigger}
          run={(name) => tenancyApi.renameTeam(workspaceId, team.teamId, name)}
          onDone={(renamed) => onDone(`Team renamed to “${renamed.name}”.`)}
        />
      )}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => !open && setDialog(null)}
        title={`Delete ${team.name}?`}
        description={
          managers.length
            ? `Members stay in the workspace and keep their records. ${managers.join(", ")} will no longer see this team's records.`
            : "Members stay in the workspace and keep their records."
        }
        confirmLabel="Delete team"
        pendingLabel="Deleting…"
        pending={removeTeam.isPending}
        error={failureOf(removeTeam.error)}
        returnFocusTo={trigger}
        onConfirm={() => {
          // The card unmounts once the list refetches, so the result is taken from the promise, not from mutate's callbacks.
          removeTeam.mutateAsync(undefined).then(
            () => {
              setDialog(null);
              onDone(`Team “${team.name}” deleted.`);
            },
            () => {},
          );
        }}
      />
    </section>
  );
}

function TeamNameDialog({
  open,
  onOpenChange,
  title,
  submitLabel,
  pendingLabel,
  initial,
  run,
  onDone,
  returnFocusTo,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  pendingLabel: string;
  initial: string;
  run: (name: string) => Promise<Team>;
  onDone: (team: Team) => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(initial);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const save = useTenancyCommand(workspaceId, run, ["teams", "members"]);
  const length = Array.from(name).length;
  const close = (next: boolean) => {
    if (save.isPending) return;
    onOpenChange(next);
    if (!next) {
      setName(initial);
      setFieldError(undefined);
      save.reset();
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={title}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = teamNameInput.safeParse({ name });
            if (!parsed.success) {
              setFieldError(parsed.error.issues[0]?.message);
              return;
            }
            setFieldError(undefined);
            save.mutate(parsed.data.name, {
              onSuccess: (team) => {
                onDone(team);
                close(false);
              },
              onError: (error) => {
                if (error instanceof ApiFailure && error.details.name) setFieldError(error.details.name);
              },
            });
          }}
        >
          <FormField
            id="team-name"
            label="Team name"
            required
            value={name}
            maxLength={400}
            disabled={save.isPending}
            onChange={(event) => setName(event.target.value)}
            hint={length > 180 ? `${length} of 200 characters` : "Unique in this workspace."}
            error={fieldError}
          />
          {save.error && !(save.error instanceof ApiFailure && save.error.details.name) && (
            <ErrorState
              message={failureMessage(save.error)}
              requestId={save.error instanceof ApiFailure ? save.error.requestId : undefined}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel={pendingLabel}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Two team cards: name and count, members, and the "Add a member" row. */
export function TeamsSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-4">
      {times(2).map((team) => (
        <div key={team} className="min-w-0 rounded-surface border border-border-subtle bg-surface">
          <div className="flex items-start gap-3 border-b border-border-subtle px-4 py-3">
            <div className="grid min-w-0 flex-1 gap-0.5">
              <TextSkeleton line="h-6" className="w-36" />
              <TextSkeleton line="h-4" className="w-48" />
            </div>
            <MenuSkeleton className="size-9" />
          </div>
          <div className="grid divide-y divide-border-subtle">
            {times(2).map((row) => (
              <div key={row} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
                <div className="min-w-0 flex-1 basis-40">
                  <TextSkeleton className={shortWidthAt(team + row)} />
                </div>
                <BadgeSkeleton />
                <MenuSkeleton />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2 border-t border-border-subtle bg-surface-subtle px-4 py-3">
            <FieldSkeleton label="Add a member" required kind="select" className="flex-1 basis-56" />
            <ButtonSkeleton className="w-16" />
          </div>
        </div>
      ))}
    </div>
  );
}
