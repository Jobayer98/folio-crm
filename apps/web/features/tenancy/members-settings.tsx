"use client";
import type { WorkspaceRole } from "@folio/contracts/tenancy";
import { Ellipsis, UserPlus } from "lucide-react";
import Link from "next/link";
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { LoadingStatus } from "../../components/shared/loading-status";
import { ConfirmDialog } from "../../components/shared/confirm-dialog";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { PageHeader } from "../../components/shared/page-header";
import { SelectField } from "../../components/shared/select-field";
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
import { ApiFailure, failureMessage, tenancyApi, type Member, failureReference, failureScope } from "./api";
import { useWorkspaceId } from "./app-shell";
import { InvitationRowsSkeleton, InvitationsSection, InviteDialog } from "./invitations-section";
import { memberRoleLabel, roleLabel } from "./labels";
import { useMembers, useMembership, useRoles, useTeams, useTenancyCommand } from "./queries";
import { BadgeSkeleton, MenuSkeleton, TextSkeleton, shortWidthAt, times, widthAt } from "../../components/shared/skeletons";

type Me = { membershipId: string; role: WorkspaceRole; permissions: readonly string[] };

/**
 * Roles the caller may set on this member (BR-TEN-004, the Admin-on-Admin rule, and BR-TEN-035: Admins move members
 * between Manager, Rep and custom roles; nobody gives themself a custom role). The server decides regardless.
 */
function assignableRoles(me: Me, target: Member): WorkspaceRole[] {
  if (target.status !== "ACTIVE" || !me.permissions.includes("members.role.update")) return [];
  const self = target.membershipId === me.membershipId;
  if (self && target.role === "CUSTOM") return [];
  const custom: WorkspaceRole[] = self ? [] : ["CUSTOM"];
  if (me.role === "OWNER") return ["OWNER", "ADMIN", "MANAGER", "REP", ...custom];
  return ["MANAGER", "REP", "CUSTOM"].includes(target.role) ? ["MANAGER", "REP", ...custom] : [];
}
function canDeactivate(me: Me, target: Member) {
  if (target.status !== "ACTIVE" || target.membershipId === me.membershipId) return false;
  if (!me.permissions.includes("members.deactivate")) return false;
  return me.role === "OWNER" || target.role === "MANAGER" || target.role === "REP" || target.role === "CUSTOM";
}

const failureOf = (error: unknown) =>
  error ? { message: failureMessage(error), requestId: error instanceof ApiFailure ? error.requestId : undefined } : null;

/** Settings → Members: everyone reads; Owner and Admin change roles, deactivate and invite. */
export function MembersSettings() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const members = useMembers(workspaceId);
  const teams = useTeams(workspaceId);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const [inviting, setInviting] = useState(false);
  const me = membership.data;
  const canInvite = Boolean(me?.permissions.includes("invitations.manage"));
  const withEmail = Boolean(me?.permissions.includes("members.email.read"));

  const teamNames = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const team of teams.data ?? []) {
      for (const m of team.members) map.set(m.membershipId, [...(map.get(m.membershipId) ?? []), team.name]);
    }
    return map;
  }, [teams.data]);
  const rows = members.data?.pages.flatMap((page) => page.data) ?? [];
  // Whose records the caller may move: anyone for an Owner or Admin, a Manager's own teams. The server decides regardless.
  const reassignable = useMemo(() => {
    if (!me?.permissions.includes("members.reassign")) return new Set<string>();
    if (me.role === "OWNER" || me.role === "ADMIN") return null;
    const ids = new Set<string>([me.membershipId]);
    for (const team of teams.data ?? []) {
      if (!team.members.some((m) => m.membershipId === me.membershipId && m.isManager)) continue;
      for (const m of team.members) ids.add(m.membershipId);
    }
    return ids;
  }, [me, teams.data]);

  return (
    <div className="grid min-w-0 gap-8">
      <PageHeader level={2}
        title="Members"
        description="Everyone in this workspace, their role and their teams."
        actions={
          canInvite ? (
            <Button variant="primary" onClick={() => setInviting(true)}>
              <UserPlus aria-hidden="true" />
              Invite member
            </Button>
          ) : undefined
        }
      />
      {failureScope(members) === "refresh" && (
        <RefreshFailure requestId={failureReference(members.error)} onRetry={() => void members.refetch()} />
      )}
      {failureScope(members) === "load" ? (
        <ErrorState
          message={failureMessage(members.error)}
          requestId={members.error instanceof ApiFailure ? members.error.requestId : undefined}
          onRetry={() => void members.refetch()}
        />
      ) : !members.data || !me ? (
        <div className="grid gap-2" aria-busy="true">
          <LoadingStatus label="Loading members" />
          <MembersTableSkeleton />
        </div>
      ) : (
        <section aria-labelledby="members-title" className="grid min-w-0 gap-3">
          <h2 id="members-title" className="m-0 text-base font-semibold">
            {rows.length === 1 ? "1 member" : `${rows.length} members`}
          </h2>
          <section
            // relative: the sr-only header label is absolutely positioned and must be clipped by this region.
            className="relative min-w-0 overflow-x-auto rounded-surface border border-border-subtle bg-surface"
            aria-labelledby="members-title"
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard (WCAG 2.1.1).
            tabIndex={0}
          >
            <table className="w-full border-collapse text-left text-sm max-md:block md:min-w-[40rem]">
              <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:sr-only">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">Name</th>
                  {withEmail && <th scope="col" className="px-4 py-2.5 font-medium">Email</th>}
                  <th scope="col" className="px-4 py-2.5 font-medium">Role</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Teams</th>
                  <th scope="col" className="w-14 px-2 py-2.5 font-medium">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="max-md:block">
                {rows.map((member) => (
                  <MemberRow
                    key={member.membershipId}
                    member={member}
                    me={me}
                    withEmail={withEmail}
                    teams={teamNames.get(member.membershipId) ?? []}
                    reassignable={reassignable === null || reassignable.has(member.membershipId)}
                    onDone={setToast}
                  />
                ))}
              </tbody>
            </table>
          </section>
          {members.hasNextPage && (
            <div>
              <Button size="sm" pending={members.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void members.fetchNextPage()}>
                Show more members
              </Button>
            </div>
          )}
        </section>
      )}
      {canInvite && me && <InvitationsSection workspaceId={workspaceId} callerRole={me.role} onDone={setToast} />}
      {canInvite && me && (
        <InviteDialog
          open={inviting}
          onOpenChange={setInviting}
          workspaceId={workspaceId}
          callerRole={me.role}
          onDone={setToast}
        />
      )}
      <Toast message={toast} onDismiss={dismiss} />
    </div>
  );
}

function MemberRow({
  member,
  me,
  withEmail,
  teams,
  reassignable,
  onDone,
}: {
  member: Member;
  me: Me;
  withEmail: boolean;
  teams: string[];
  reassignable: boolean;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [dialog, setDialog] = useState<"role" | "deactivate" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const roles = assignableRoles(me, member);
  const deactivatable = canDeactivate(me, member);
  const self = member.membershipId === me.membershipId;
  return (
    <tr className="border-t border-border-subtle align-top max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:first:border-t-0">
      <td className="max-w-72 px-4 py-3 max-md:col-start-1 max-md:max-w-none max-md:p-0">
        <span className="font-medium text-ink [overflow-wrap:anywhere]">{member.name}</span>
        {self && <span className="ml-2 text-xs text-ink-subtle">(you)</span>}
      </td>
      {withEmail && <td className="max-w-64 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] max-md:col-start-1 max-md:max-w-none max-md:p-0">{member.email}</td>}
      <td className="px-4 py-3 max-md:col-start-1 max-md:max-w-none max-md:p-0">
        <Badge>{memberRoleLabel(member)}</Badge>
      </td>
      <td className="px-4 py-3 max-md:col-start-1 max-md:max-w-none max-md:p-0">
        {member.status === "ACTIVE" ? (
          <span className="text-ink-muted">Active</span>
        ) : (
          <Badge tone="warning">Deactivated</Badge>
        )}
      </td>
      <td className="max-w-56 px-4 py-3 text-ink-muted [overflow-wrap:anywhere] max-md:before:content-['Teams:_'] max-md:col-start-1 max-md:max-w-none max-md:p-0">
        {teams.length ? teams.join(", ") : <span className="text-ink-subtle">None</span>}
      </td>
      <td className="px-2 py-2 max-md:col-start-2 max-md:row-start-1 max-md:p-0">
        {(roles.length > 0 || deactivatable || reassignable) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="ghost" size="icon" className="size-9" aria-label={`Actions for ${member.name}`}>
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {roles.length > 0 && <DropdownMenuItem onSelect={() => setDialog("role")}>Change role…</DropdownMenuItem>}
              {reassignable && (
                <DropdownMenuItem asChild>
                  <Link href={`/w/${workspaceId}/settings/members/reassign?from=${member.membershipId}`}>Reassign records…</Link>
                </DropdownMenuItem>
              )}
              {deactivatable && (
                <DropdownMenuItem className="text-danger" onSelect={() => setDialog("deactivate")}>
                  Deactivate…
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {dialog === "role" && (
          <RoleDialog
            member={member}
            roles={roles}
            workspaceId={workspaceId}
            returnFocusTo={trigger}
            onClose={() => setDialog(null)}
            onDone={onDone}
          />
        )}
        {dialog === "deactivate" && (
          <DeactivateDialog
            member={member}
            workspaceId={workspaceId}
            returnFocusTo={trigger}
            onClose={() => setDialog(null)}
            onDone={onDone}
          />
        )}
      </td>
    </tr>
  );
}

function RoleDialog({
  member,
  roles,
  workspaceId,
  returnFocusTo,
  onClose,
  onDone,
}: {
  member: Member;
  roles: WorkspaceRole[];
  workspaceId: string;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  // A built-in role by its name, or "custom:<id>" for a custom role.
  const current = member.role === "CUSTOM" && member.customRoleId ? `custom:${member.customRoleId}` : member.role;
  const [role, setRole] = useState<string>(current);
  const customRoles = useRoles(workspaceId);
  const change = useTenancyCommand(
    workspaceId,
    (next: string) =>
      tenancyApi.updateMember(
        workspaceId,
        member.membershipId,
        next.startsWith("custom:")
          ? { expectedVersion: member.version, role: "CUSTOM", customRoleId: next.slice("custom:".length) }
          : { expectedVersion: member.version, role: next as WorkspaceRole },
      ),
    ["members", "teams", "membership", "roles"],
  );
  const loses = member.role === "MANAGER" && role !== "MANAGER";
  const options = [
    ...roles.filter((value) => value !== "CUSTOM").map((value) => ({ value: value as string, label: roleLabel[value] })),
    ...(roles.includes("CUSTOM") ? (customRoles.data?.custom ?? []).map((custom) => ({ value: `custom:${custom.roleId}`, label: custom.name })) : []),
  ];
  const chosenLabel = options.find((option) => option.value === role)?.label ?? memberRoleLabel(member);
  return (
    <Dialog open onOpenChange={(open) => !open && !change.isPending && onClose()}>
      <DialogContent
        title="Change role"
        description={<>Choose the role for {member.name}.</>}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusTo.current?.focus();
        }}
      >
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(role, {
              onSuccess: () => {
                onDone(`${member.name} is now ${chosenLabel}.`);
                onClose();
              },
            });
          }}
        >
          <SelectField
            id={`role-${member.membershipId}`}
            label="Role"
            required
            value={role}
            onValueChange={setRole}
            options={options}
            hint={
              loses
                ? "They will stop managing their teams and see only their own records."
                : role.startsWith("custom:")
                  ? "A custom role gives exactly the permissions set in Roles & permissions."
                  : "Owners and Admins manage the workspace; Managers see their teams' records; Reps see their own."
            }
          />
          {change.error && (
            <ErrorState
              tone={change.error instanceof ApiFailure && change.error.status === 409 ? "warning" : "danger"}
              message={failureMessage(change.error)}
              requestId={change.error instanceof ApiFailure ? change.error.requestId : undefined}
            />
          )}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={change.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={change.isPending} pendingLabel="Saving…" disabled={role === current}>
              Change role
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeactivateDialog({
  member,
  workspaceId,
  returnFocusTo,
  onClose,
  onDone,
}: {
  member: Member;
  workspaceId: string;
  returnFocusTo: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const deactivate = useTenancyCommand(
    workspaceId,
    () => tenancyApi.updateMember(workspaceId, member.membershipId, { expectedVersion: member.version, status: "DEACTIVATED" }),
    ["members", "teams"],
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Deactivate ${member.name}?`}
      description="They lose access to this workspace immediately. Their records and team memberships stay. To restore access, invite them again."
      confirmLabel="Deactivate"
      pendingLabel="Deactivating…"
      pending={deactivate.isPending}
      error={failureOf(deactivate.error)}
      returnFocusTo={returnFocusTo}
      onConfirm={() =>
        deactivate.mutate(undefined, {
          onSuccess: () => {
            onDone(`${member.name} was deactivated.`);
            onClose();
          },
        })
      }
    />
  );
}

/** The member count and table before the first answer. Below 768 px each row stacks, as the real rows do. */
function MembersTableSkeleton() {
  const cell = "px-4 py-3 max-md:col-start-1 max-md:p-0";
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-3">
      <TextSkeleton line="h-6" className="w-28" />
      <div className="overflow-hidden rounded-surface border border-border-subtle bg-surface">
        <table className="w-full border-collapse text-left text-sm max-md:block">
          <thead className="bg-surface-subtle text-xs font-medium text-ink-muted max-md:hidden">
            <tr>
              {["Name", "Email", "Role", "Status", "Teams"].map((label) => (
                <th key={label} className="px-4 py-2.5 font-medium">
                  {label}
                </th>
              ))}
              <th className="w-14" />
            </tr>
          </thead>
          <tbody className="max-md:block">
            {times(4).map((row) => (
              <tr
                key={row}
                className="border-t border-border-subtle max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-1 max-md:px-4 max-md:py-3 max-md:first:border-t-0"
              >
                <td className={cell}>
                  <TextSkeleton className={shortWidthAt(row + 1)} />
                </td>
                <td className={cell}>
                  <TextSkeleton className={widthAt(row)} />
                </td>
                <td className={cell}>
                  <BadgeSkeleton />
                </td>
                <td className={cell}>
                  <TextSkeleton className="w-12" />
                </td>
                <td className={cell}>
                  <TextSkeleton className={shortWidthAt(row + 4)} />
                </td>
                <td className="px-2 py-2 max-md:col-start-2 max-md:row-start-1 max-md:p-0">
                  <MenuSkeleton />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Everything under the Members heading, for the route's placeholder. */
export function MembersSkeleton() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-8">
      <MembersTableSkeleton />
      <div className="grid min-w-0 gap-3">
        <div className="grid gap-1">
          <p className="m-0 text-base font-semibold text-ink">Pending invitations</p>
          <TextSkeleton className="w-4/5" />
        </div>
        <InvitationRowsSkeleton />
      </div>
    </div>
  );
}
