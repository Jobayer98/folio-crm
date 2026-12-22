"use client";
import { createRoleInput, grantablePermissions, type GrantScope } from "@folio/contracts/tenancy";
import { ChevronDown, Ellipsis, Plus, ShieldCheck } from "lucide-react";
import { type RefObject, useCallback, useRef, useState } from "react";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
import { BadgeSkeleton, MenuSkeleton, TextSkeleton, times } from "../../components/shared/skeletons";
import { Toast } from "../../components/shared/toast";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../../components/ui/dropdown-menu";
import { ApiFailure, type BuiltInRoleView, type CustomRole, type RoleGrant, failureMessage, failureReference, failureScope, tenancyApi } from "./api";
import { useWorkspaceId } from "./app-shell";
import { permissionAreas, permissionLabel, roleLabel, scopeLabel } from "./labels";
import { useMembership, useRoles, useTenancyCommand } from "./queries";

const DESCRIPTION = "Decide what each person can see and do. Built-in roles are fixed; custom roles grant only what you choose.";
const YES = "YES";
const scoped = new Map<string, boolean>(grantablePermissions.map((p) => [p.permission, p.scoped]));
// The grantable permissions in the order and areas people read them in.
const grantableAreas = permissionAreas
  .map((group) => ({ area: group.area, permissions: group.permissions.filter(([permission]) => scoped.has(permission)) }))
  .filter((group) => group.permissions.length > 0);
const scopeOptions = (["OWN", "TEAM", "DEPARTMENT", "ALL"] as const).map((value) => ({ value, label: scopeLabel[value] }));
// A new role starts with what every member needs to use the workspace at all.
const basics: RoleGrant[] = [
  { permission: "workspace.settings.read", scope: null },
  { permission: "members.read", scope: null },
  { permission: "teams.read", scope: null },
  { permission: "pipelines.read", scope: null },
];

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** Settings → Roles & permissions: everyone reads; Owner and Admin create, edit and delete custom roles. */
export function RolesSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const roles = useRoles(workspaceId);
  const canManage = Boolean(membership.data?.permissions.includes("roles.manage"));
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const ready = roles.data && membership.data;

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader
        level={2}
        title="Roles & permissions"
        description={DESCRIPTION}
        actions={
          canManage && ready ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              <Plus aria-hidden="true" />
              Create role
            </Button>
          ) : undefined
        }
      />
      {failureScope(roles) === "refresh" && <RefreshFailure requestId={failureReference(roles.error)} onRetry={() => void roles.refetch()} />}
      {failureScope(roles) === "load" ? (
        <ErrorState message={failureMessage(roles.error)} requestId={failureReference(roles.error)} onRetry={() => void roles.refetch()} />
      ) : !ready ? (
        <div className="grid gap-4" aria-busy="true">
          <LoadingStatus label="Loading roles" />
          <RolesSkeleton />
        </div>
      ) : (
        <>
          <section aria-label="Custom roles" className="grid gap-3">
            <h3 className="m-0 text-base font-semibold">Custom roles</h3>
            {roles.data.custom.length === 0 ? (
              <div className="grid justify-items-center gap-3 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
                <ShieldCheck className="size-8 text-ink-subtle" aria-hidden="true" />
                <p className="m-0 max-w-sm text-sm text-ink-muted">
                  {canManage
                    ? "No custom roles yet. Create one when a built-in role gives someone too much or too little."
                    : "No custom roles yet. Owners and Admins can create them."}
                </p>
              </div>
            ) : (
              <ul className="m-0 grid list-none gap-3 p-0">
                {roles.data.custom.map((role) => (
                  <CustomRoleRow key={role.roleId} role={role} canManage={canManage} onDone={setToast} />
                ))}
              </ul>
            )}
          </section>
          <section aria-label="Built-in roles" className="grid gap-3">
            <h3 className="m-0 text-base font-semibold">Built-in roles</h3>
            <ul className="m-0 grid list-none gap-3 p-0">
              {roles.data.builtIn.map((role) => (
                <BuiltInRoleRow key={role.role} role={role} />
              ))}
            </ul>
          </section>
        </>
      )}
      {creating && (
        <RoleDialog
          title="Create role"
          submitLabel="Create role"
          pendingLabel="Creating…"
          onClose={() => setCreating(false)}
          run={(input) => tenancyApi.createRole(workspaceId, input)}
          onDone={(role) => setToast(`Role “${role.name}” created.`)}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

const holders = (count: number) => (count === 1 ? "1 member" : `${count} members`);

/** A role's permissions grouped by area, in the order the editor shows them. */
function GrantList({ grants }: { grants: ReadonlyArray<{ permission: string; scope?: GrantScope | null }> }) {
  const byPermission = new Map(grants.map((grant) => [grant.permission, grant]));
  const groups = permissionAreas
    .map((group) => ({ area: group.area, grants: group.permissions.flatMap(([permission]) => byPermission.get(permission) ?? []) }))
    .filter((group) => group.grants.length > 0);
  return (
    <div className="grid gap-x-6 gap-y-3 md:grid-cols-2 lg:grid-cols-3">
      {groups.map((group) => (
        <div key={group.area} className="grid min-w-0 content-start gap-1">
          <h5 className="m-0 text-xs font-semibold tracking-wide text-ink-muted uppercase">{group.area}</h5>
          <ul className="m-0 grid list-none gap-0.5 p-0 text-sm">
            {group.grants.map((grant) => (
              <li key={grant.permission} className="min-w-0 [overflow-wrap:anywhere]">
                {permissionLabel(grant.permission)}
                {grant.scope && <span className="text-ink-muted"> · {scopeLabel[grant.scope]}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function BuiltInRoleRow({ role }: { role: BuiltInRoleView }) {
  const [open, setOpen] = useState(false);
  const id = `builtin-${role.role}`;
  return (
    <li className="min-w-0 rounded-surface border border-border-subtle bg-surface">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-3 rounded-surface border-0 bg-transparent px-4 py-3 text-left text-ink"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="font-semibold">{roleLabel[role.role]}</span>
          <span className="text-xs text-ink-muted">
            {holders(role.holderCount)} · {role.permissions.length} permissions
          </span>
        </span>
        <Badge>Built-in</Badge>
        <ChevronDown className={`size-4 shrink-0 text-ink-muted ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} className="border-t border-border-subtle px-4 py-3">
          <GrantList grants={role.permissions.map((permission) => ({ permission }))} />
        </div>
      )}
    </li>
  );
}

function CustomRoleRow({ role, canManage, onDone }: { role: CustomRole; canManage: boolean; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"edit" | "delete" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const remove = useTenancyCommand(workspaceId, () => tenancyApi.deleteRole(workspaceId, role.roleId), ["roles", "members"]);
  const headingId = `role-${role.roleId}`;
  return (
    <li aria-labelledby={headingId} className="flex min-w-0 items-start gap-3 rounded-surface border border-border-subtle bg-surface px-4 py-3">
      <div className="grid min-w-0 flex-1 gap-2">
        <div className="grid gap-0.5">
          <h4 id={headingId} className="m-0 text-base font-semibold [overflow-wrap:anywhere]">
            {role.name}
          </h4>
          <p className="m-0 text-xs text-ink-muted">
            {holders(role.holderCount)} · {role.grants.length === 1 ? "1 permission" : `${role.grants.length} permissions`}
          </p>
          {role.description && <p className="m-0 text-sm text-ink-muted [overflow-wrap:anywhere]">{role.description}</p>}
        </div>
        <GrantList grants={role.grants} />
      </div>
      {canManage && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for role ${role.name}`}>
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
        <RoleDialog
          title="Edit role"
          submitLabel="Save changes"
          pendingLabel="Saving…"
          role={role}
          returnFocusTo={trigger}
          onClose={() => setDialog(null)}
          run={(input) => tenancyApi.updateRole(workspaceId, role.roleId, { ...input, expectedVersion: role.version })}
          onDone={(saved) => onDone(`Role “${saved.name}” saved.${saved.holderCount ? " Its members have the new permissions now." : ""}`)}
        />
      )}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => {
          if (open) return;
          setDialog(null);
          remove.reset();
        }}
        title={`Delete ${role.name}?`}
        description={
          role.holderCount
            ? `${holders(role.holderCount)} still ${role.holderCount === 1 ? "holds" : "hold"} this role. Give them another role in Members first.`
            : "Nobody holds this role. Deleting it cannot be undone."
        }
        confirmLabel="Delete role"
        pendingLabel="Deleting…"
        pending={remove.isPending}
        error={failureOf(remove.error)}
        returnFocusTo={trigger}
        onConfirm={() =>
          // The row unmounts once the list refetches, so the result is taken from the promise, not from mutate's callbacks.
          remove.mutateAsync(undefined).then(
            () => {
              setDialog(null);
              onDone(`Role “${role.name}” deleted.`);
            },
            () => {},
          )
        }
      />
    </li>
  );
}

type RoleInput = { name: string; description: string | null; grants: RoleGrant[] };

function RoleDialog({
  title,
  submitLabel,
  pendingLabel,
  role,
  run,
  onDone,
  onClose,
  returnFocusTo,
}: {
  title: string;
  submitLabel: string;
  pendingLabel: string;
  role?: CustomRole;
  run: (input: RoleInput) => Promise<CustomRole>;
  onDone: (role: CustomRole) => void;
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLButtonElement | null>;
}) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState(role?.name ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  // Permission → "" (not given), YES (given, no scope) or a scope.
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries((role?.grants ?? basics).map((grant) => [grant.permission, grant.scope ?? YES])),
  );
  const [errors, setErrors] = useState<{ name?: string | undefined; description?: string | undefined; grants?: string | undefined }>({});
  const save = useTenancyCommand(workspaceId, run, ["roles", "members", "membership"]);
  const dirty =
    name !== (role?.name ?? "") ||
    description !== (role?.description ?? "") ||
    JSON.stringify(Object.entries(chosen).filter(([, v]) => v).sort()) !==
      JSON.stringify((role?.grants ?? basics).map((g) => [g.permission, g.scope ?? YES]).sort());
  const close = (open: boolean) => {
    if (open || save.isPending) return;
    onClose();
  };

  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        title={title}
        description="Choose what members with this role can do, and over whose records."
        className="w-[min(44rem,calc(100vw-2rem))]"
        unsaved={dirty && !save.isPending}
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
            const grants = Object.entries(chosen)
              .filter(([, value]) => value)
              .map(([permission, value]) => ({ permission, scope: value === YES ? null : (value as GrantScope) }));
            const input = { name, description: description.trim() ? description : null, grants };
            const parsed = createRoleInput.safeParse(input);
            if (!parsed.success) {
              const issue = parsed.error.issues[0];
              const field = issue?.path[0];
              setErrors(field === "grants" ? { grants: issue?.message } : field === "description" ? { description: issue?.message } : { name: issue?.message });
              return;
            }
            setErrors({});
            save.mutate(
              { name: parsed.data.name, description: parsed.data.description ?? null, grants: parsed.data.grants },
              {
                onSuccess: (saved) => {
                  onDone(saved);
                  onClose();
                },
                onError: (error) => {
                  if (error instanceof ApiFailure) setErrors({ name: error.details.name, grants: error.details.grants });
                },
              },
            );
          }}
        >
          <div className="grid gap-4 md:grid-cols-2">
            <FormField
              id="role-name"
              label="Role name"
              required
              value={name}
              maxLength={80}
              disabled={save.isPending}
              onChange={(event) => {
                setName(event.target.value);
                setErrors((current) => ({ ...current, name: undefined }));
              }}
              hint="Up to 40 characters, unique in this workspace."
              error={errors.name}
            />
            <FormField
              id="role-description"
              label="Description"
              value={description}
              maxLength={400}
              disabled={save.isPending}
              onChange={(event) => setDescription(event.target.value)}
              hint="Optional. Who this role is for."
              error={errors.description}
            />
          </div>
          <fieldset className="m-0 grid min-w-0 gap-4 border-0 p-0" aria-describedby={errors.grants ? "role-grants-error" : "role-grants-hint"}>
            <legend className="label-required mb-1 p-0 text-sm font-medium">Permissions</legend>
            <p id="role-grants-hint" className="m-0 text-xs text-ink-muted">
              Members with this role get only what you choose here. Some permissions, such as managing people or the
              workspace, are never given to custom roles.
            </p>
            {grantableAreas.map((group) => (
              <div key={group.area} className="grid gap-2">
                <h4 className="m-0 text-xs font-semibold tracking-wide text-ink-muted uppercase">{group.area}</h4>
                <div className="grid gap-x-6 gap-y-2 md:grid-cols-2">
                  {group.permissions.map(([permission, label]) => (
                    <div key={permission} className="grid min-w-0 grid-cols-[minmax(0,1fr)_10.5rem] items-center gap-2">
                      {/* The select carries the same text as its own label; this copy is for sighted readers. */}
                      <span aria-hidden="true" className="text-sm [overflow-wrap:anywhere]">
                        {label}
                      </span>
                      <SelectField
                        id={`grant-${permission}`}
                        label={label}
                        hideLabel
                        value={chosen[permission] ?? ""}
                        emptyLabel="No"
                        disabled={save.isPending}
                        onValueChange={(value) => {
                          setChosen((current) => ({ ...current, [permission]: value }));
                          setErrors((current) => ({ ...current, grants: undefined }));
                        }}
                        options={scoped.get(permission) ? scopeOptions : [{ value: YES, label: "Yes" }]}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
            {errors.grants && (
              <p id="role-grants-error" className="m-0 text-sm text-danger">
                {errors.grants}
              </p>
            )}
          </fieldset>
          {save.error && !(save.error instanceof ApiFailure && (save.error.details.name || save.error.details.grants)) && (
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

/** A custom role row and the four built-in rows: name, counts, badges and the actions menu. */
export function RolesSkeleton() {
  return (
    <div aria-hidden="true" className="grid gap-3">
      <TextSkeleton line="h-6" className="w-32" />
      {times(5).map((row) => (
        <div key={row} className="flex min-w-0 items-center gap-3 rounded-surface border border-border-subtle bg-surface px-4 py-3">
          <div className="grid min-w-0 flex-1 gap-0.5">
            <TextSkeleton line="h-6" className="w-32" />
            <TextSkeleton line="h-4" className="w-44" />
          </div>
          {row === 0 ? <MenuSkeleton className="size-9" /> : <BadgeSkeleton />}
        </div>
      ))}
    </div>
  );
}
