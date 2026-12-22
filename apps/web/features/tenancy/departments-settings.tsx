"use client";
import { createDepartmentInput } from "@folio/contracts/tenancy";
import { Building2, Ellipsis, Plus } from "lucide-react";
import { type RefObject, useCallback, useRef, useState } from "react";
import { ComboboxField } from "../../components/shared/combobox-field";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { BadgeSkeleton, MenuSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { ApiFailure, type Department, type Member, type Team, failureMessage, failureReference, failureScope, tenancyApi } from "./api";
import { useWorkspaceId } from "./app-shell";
import { roleLabel } from "./labels";
import { useDepartments, useMembers, useMembership, useTeams, useTenancyCommand } from "./queries";

const NO_HEAD = "none";

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** Settings → Teams → Departments: everyone reads; Owner and Admin create, edit and delete departments. */
export function DepartmentsSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const departments = useDepartments(workspaceId);
  const teams = useTeams(workspaceId);
  const members = useMembers(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("departments.manage"));
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const active = (members.data?.pages.flatMap((page) => page.data) ?? []).filter((m) => m.status === "ACTIVE");
  const ready = departments.data && teams.data && membership.data;
  const empty = departments.data?.length === 0;
  const query = failureScope(departments) === "load" ? departments : teams;

  return (
    <section aria-label="Departments" className="grid min-w-0 gap-6">
      <PageHeader
        level={2}
        title="Departments"
        description="Group teams into departments. The head is shown as a label and gets no extra access."
        actions={
          canManage && ready && !empty ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create department
            </Button>
          ) : undefined
        }
      />
      {failureScope(departments) === "refresh" && (
        <RefreshFailure requestId={failureReference(departments.error)} onRetry={() => void departments.refetch()} />
      )}
      {failureScope(departments) === "load" || failureScope(teams) === "load" ? (
        <ErrorState
          message={failureMessage(query.error)}
          requestId={failureReference(query.error)}
          onRetry={() => {
            void departments.refetch();
            void teams.refetch();
          }}
        />
      ) : !ready ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading departments" />
          <DepartmentsSkeleton />
        </div>
      ) : empty ? (
        <div className="grid justify-items-center gap-3 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
          <Building2 className="size-8 text-ink-subtle" aria-hidden="true" />
          <h3 className="m-0 text-base font-semibold">No departments yet</h3>
          <p className="m-0 max-w-sm text-sm text-ink-muted">
            {canManage
              ? "Create a department to group related teams, such as Sales or Support."
              : "Owners and Admins can create departments."}
          </p>
          {canManage && (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create department
            </Button>
          )}
        </div>
      ) : (
        <ul className="m-0 grid list-none gap-3 p-0">
          {departments.data.map((department) => (
            <DepartmentRow
              key={department.departmentId}
              department={department}
              departments={departments.data}
              teams={teams.data}
              active={active}
              canManage={canManage}
              onDone={setToast}
            />
          ))}
        </ul>
      )}
      {canManage && creating && ready && (
        <DepartmentDialog
          title="Create department"
          submitLabel="Create department"
          pendingLabel="Creating…"
          departments={departments.data}
          teams={teams.data}
          active={active}
          onClose={() => setCreating(false)}
          run={(input) => tenancyApi.createDepartment(workspaceId, input)}
          onDone={(created) => setToast(`Department “${created.name}” created.`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </section>
  );
}

function DepartmentRow({
  department,
  departments,
  teams,
  active,
  canManage,
  onDone,
}: {
  department: Department;
  departments: Department[];
  teams: Team[];
  active: Member[];
  canManage: boolean;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const remove = useTenancyCommand(workspaceId, () => tenancyApi.deleteDepartment(workspaceId, department.departmentId), ["departments", "teams"]);
  const names = new Map(teams.map((team) => [team.teamId, team.name]));
  const headingId = `department-${department.departmentId}`;
  const count = department.teamIds.length;

  return (
    <li aria-labelledby={headingId} className="flex min-w-0 items-start gap-3 rounded-surface border border-border-subtle bg-surface px-4 py-3">
      <div className="grid min-w-0 flex-1 gap-1.5">
        <h3 id={headingId} className="m-0 text-base font-semibold [overflow-wrap:anywhere]">
          {department.name}
        </h3>
        <p className="m-0 text-xs text-ink-muted">
          {count === 1 ? "1 team" : `${count} teams`}
          {department.headName ? ` · Head: ${department.headName}` : " · No head"}
        </p>
        {count > 0 && (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={`Teams in ${department.name}`}>
            {department.teamIds.map((teamId) => (
              <li key={teamId}>
                <Badge>{names.get(teamId) ?? "Team"}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for department ${department.name}`}>
              <Ellipsis aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setDialog("edit")}>Edit…</DropdownMenuItem>
            <DropdownMenuItem className="text-danger" onSelect={() => setDialog("delete")}>
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {dialog === "edit" && (
        <DepartmentDialog
          title="Edit department"
          submitLabel="Save changes"
          pendingLabel="Saving…"
          department={department}
          departments={departments}
          teams={teams}
          active={active}
          returnFocusTo={trigger}
          onClose={() => setDialog(null)}
          run={(input) => tenancyApi.updateDepartment(workspaceId, department.departmentId, { ...input, expectedVersion: department.version })}
          onDone={(saved) => onDone(`Department “${saved.name}” saved.`)}
        />
      )}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => {
          if (open) return;
          setDialog(null);
          remove.reset();
        }}
        title={`Delete ${department.name}?`}
        description={
          count
            ? "Its teams must be removed from it first. Edit the department and clear its teams, then delete it."
            : "Its teams and members are not affected."
        }
        confirmLabel="Delete department"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        error={failureOf(remove.error)}
        returnFocusTo={trigger}
        onConfirm={() =>
          // The row unmounts once the list refetches, so the result is taken from the promise, not from mutate's callbacks.
          remove.mutateAsync(undefined).then(
            () => {
              setDialog(null);
              onDone(`Department “${department.name}” deleted.`);
            },
            () => {},
          )
        }
      />
    </li>
  );
}

type DepartmentInput = { name: string; headMembershipId: string | null; teamIds: string[] };

function DepartmentDialog({
  title,
  submitLabel,
  pendingLabel,
  department,
  departments,
  teams,
  active,
  run,
  onDone,
  onClose,
  returnFocusTo,
}: {
  title: string;
  submitLabel: string;
  pendingLabel: string;
  department?: Department;
  departments: Department[];
  teams: Team[];
  active: Member[];
  run: (input: DepartmentInput) => Promise<Department>;
  onDone: (department: Department) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(department?.name ?? "");
  const [head, setHead] = useState(department?.headMembershipId ?? NO_HEAD);
  const [picked, setPicked] = useState<Set<string>>(new Set(department?.teamIds ?? []));
  const [errors, setErrors] = useState<{ name?: string; teamIds?: string }>({});
  const save = useTenancyCommand(workspaceId, run, ["departments", "teams"]);
  // A team belongs to at most one department; teams already elsewhere are shown but cannot be chosen here.
  const elsewhere = new Map(
    departments
      .filter((other) => other.departmentId !== department?.departmentId)
      .flatMap((other) => other.teamIds.map((teamId) => [teamId, other.name] as const)),
  );
  const headOptions = [
    { value: NO_HEAD, label: "No head" },
    ...active.map((m) => ({ value: m.membershipId, label: m.name, detail: `· ${roleLabel[m.role]}` })),
  ];
  // A head who has since left stays selectable as is, so saving other changes does not clear it.
  if (department?.headMembershipId && !active.some((m) => m.membershipId === department.headMembershipId)) {
    headOptions.push({ value: department.headMembershipId, label: department.headName ?? "Former member", detail: "· Not active" });
  }
  const length = Array.from(name).length;
  const close = (open: boolean) => {
    if (open || save.isPending) return;
    onClose();
  };
  const toggle = (teamId: string, on: boolean) =>
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(teamId);
      else next.delete(teamId);
      return next;
    });

  return (
    <Dialog open onOpenChange={close}>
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
            const input = { name, headMembershipId: head === NO_HEAD ? null : head, teamIds: teams.map((t) => t.teamId).filter((id) => picked.has(id)) };
            const parsed = createDepartmentInput.safeParse(input);
            if (!parsed.success) {
              const issue = parsed.error.issues[0];
              setErrors(issue?.path[0] === "teamIds" ? { teamIds: issue.message } : { name: issue?.message });
              return;
            }
            setErrors({});
            save.mutate(
              { name: parsed.data.name, headMembershipId: parsed.data.headMembershipId ?? null, teamIds: parsed.data.teamIds ?? [] },
              {
                onSuccess: (saved) => {
                  onDone(saved);
                  onClose();
                },
                onError: (error) => {
                  if (error instanceof ApiFailure) setErrors({ name: error.details.name, teamIds: error.details.teamIds });
                },
              },
            );
          }}
        >
          <FormField
            id="department-name"
            label="Department name"
            required
            value={name}
            maxLength={120}
            disabled={save.isPending}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined }));
            }}
            hint={length > 50 ? `${length} of 60 characters` : "Unique in this workspace."}
            error={errors.name}
          />
          <ComboboxField
            id="department-head"
            label="Head"
            value={head}
            onChange={(value) => setHead(value || NO_HEAD)}
            disabled={save.isPending}
            placeholder="No head"
            searchPlaceholder="Search members"
            emptyText="No member matches."
            hint="A label only. It gives no extra access."
            options={headOptions}
          />
          <fieldset className="m-0 grid min-w-0 gap-2 border-0 p-0" aria-describedby={errors.teamIds ? "department-teams-error" : undefined}>
            <legend className="mb-1 p-0 text-sm font-medium">Teams</legend>
            {teams.length === 0 ? (
              <p className="m-0 text-sm text-ink-muted">There are no teams yet. Create teams first, then add them here.</p>
            ) : (
              <ul className="m-0 grid max-h-64 list-none gap-1 overflow-y-auto p-0">
                {teams.map((team) => {
                  const id = `department-team-${team.teamId}`;
                  const other = elsewhere.get(team.teamId);
                  return (
                    <li key={team.teamId} className="flex min-h-9 items-center gap-2">
                      <Checkbox
                        id={id}
                        checked={picked.has(team.teamId)}
                        disabled={save.isPending || Boolean(other)}
                        onCheckedChange={(next) => toggle(team.teamId, next === true)}
                      />
                      <label htmlFor={id} className={`min-w-0 flex-1 text-sm [overflow-wrap:anywhere] ${other ? "text-ink-muted" : "cursor-pointer"}`}>
                        {team.name}
                        {other && <span className="text-xs"> · In {other}</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {errors.teamIds && (
              <p id="department-teams-error" className="m-0 text-sm text-danger">
                {errors.teamIds}
              </p>
            )}
          </fieldset>
          {save.error && !(save.error instanceof ApiFailure && (save.error.details.name || save.error.details.teamIds)) && (
            <ErrorState message={failureMessage(save.error)} requestId={failureReference(save.error)} />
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

/** Two department rows: name, count and head, team badges, and the actions menu. */
export function DepartmentsSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-3">
      {times(2).map((row) => (
        <div key={row} className="flex min-w-0 items-start gap-3 rounded-surface border border-border-subtle bg-surface px-4 py-3">
          <div className="grid min-w-0 flex-1 gap-1.5">
            <TextSkeleton line="h-6" className="w-40" />
            <TextSkeleton line="h-4" className="w-32" />
            <div className="flex gap-1.5">
              <BadgeSkeleton />
              <BadgeSkeleton />
            </div>
          </div>
          <MenuSkeleton className="size-9" />
        </div>
      ))}
    </div>
  );
}
