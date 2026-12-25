"use client";
import { ArrowRight, Ban, CirclePlay, KeyRound, LockOpen, Send, UserCog } from "lucide-react";
import { useState } from "react";
import { SelectField, TextArea, TextField } from "../../components/fields";
import { ConfirmDialog, type ConfirmProps, Dialog, type MenuEntry, useToast } from "../../components/overlays";
import { Button, Callout, ErrorState, FailureCallout } from "../../components/ui";
import { ApiFailure, type Schema, api, failureText } from "../../lib/api";
import { deviceName, plural } from "../../lib/format";
import { required, useForm } from "../../lib/form";
import { type Session, useSession } from "../shell/public";
import { type Admin, holdsMore, useRefresh, useRoles } from "./data";

const actions = {
  resend: { label: "Resend invitation", icon: Send },
  role: { label: "Change role", icon: UserCog },
  unlock: { label: "Unlock", icon: LockOpen },
  reset: { label: "Reset code", icon: KeyRound },
  restore: { label: "Restore access", icon: CirclePlay },
  suspend: { label: "Suspend", icon: Ban, danger: true },
} as const;
export type AdminAction = keyof typeof actions;

/** Only a Super Admin suspends a Super Admin, changes their role or resets their code. */
export const outranks = (admin: Admin, me: Session["me"]) => admin.role.name === "Super Admin" && me.role !== "Super Admin";

/** What the signed-in administrator may do with another one now. Nothing with their own account. */
function possible(admin: Admin, { me, can }: Session): AdminAction[] {
  if (!can("admins.manage") || admin.id === me.id) return [];
  const allowed = !outranks(admin, me);
  return [
    ...(admin.status === "INVITED" ? (["resend"] as const) : []),
    ...(allowed ? (["role"] as const) : []),
    ...(admin.locked && me.role === "Super Admin" ? (["unlock"] as const) : []),
    ...(allowed && admin.codeSet ? (["reset"] as const) : []),
    ...(admin.status === "SUSPENDED" ? (["restore"] as const) : allowed ? (["suspend"] as const) : []),
  ];
}

/** The actions for an administrator, as menu entries, and the dialog of the one chosen. */
export function useAdminActions() {
  const session = useSession();
  const refresh = useRefresh();
  const toast = useToast();
  const [chosen, setChosen] = useState<{ action: Exclude<AdminAction, "resend">; admin: Admin }>();

  async function run(action: AdminAction, admin: Admin) {
    if (action !== "resend") return setChosen({ action, admin });
    try {
      await api("POST", `operators/${admin.id}/resend-invitation`);
      toast("Invitation sent again", { detail: `The link before it no longer works. ${admin.email}` });
    } catch (error) {
      toast("Invitation not sent", { tone: "danger", detail: failureText(error) });
    }
    await refresh();
  }
  const entries = (admin: Admin): Array<Exclude<MenuEntry, "separator">> => possible(admin, session).map((action) => ({ ...actions[action], onSelect: () => void run(action, admin) }));
  const menu = (admin: Admin): MenuEntry[] => [{ label: "View administrator", icon: ArrowRight, href: `/admins/${admin.id}` }, ...entries(admin)];
  const close = () => setChosen(undefined);
  const dialog =
    chosen === undefined ? null : chosen.action === "role" ? <RoleDialog admin={chosen.admin} close={close} /> : <StateDialog action={chosen.action} admin={chosen.admin} close={close} />;
  return { entries, menu, dialog };
}

/** A change made meanwhile by someone else is shown behind the dialog, which says so. */
async function refreshOnConflict<T>(work: Promise<T>, refresh: () => Promise<unknown>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 409) void refresh();
    throw error;
  }
}

function StateDialog({ action, admin, close }: { action: "unlock" | "reset" | "restore" | "suspend"; admin: Admin; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const { name, sessions } = admin;
  const texts: Record<typeof action, Pick<ConfirmProps, "title" | "confirmLabel" | "impact" | "danger" | "reasonLabel"> & { path: string; done: string }> = {
    suspend: {
      path: "suspend", title: `Suspend ${name}?`, confirmLabel: "Suspend administrator", danger: true, done: `${name} suspended`,
      impact: admin.status === "INVITED" ? ["The invitation stops working."] : ["They cannot sign in to the platform admin.", sessions === 0 ? "They are not signed in now." : `${plural(sessions, "open session")} ${sessions === 1 ? "ends" : "end"} now.`],
    },
    restore: {
      path: "restore", title: `Restore ${name}?`, confirmLabel: "Restore access", done: `${name} restored`,
      impact: ["They get back the access they had, with the role they have now.", "Someone who never accepted the invitation needs a new one."],
    },
    unlock: { path: "unlock", title: `Unlock ${name}?`, confirmLabel: "Unlock", done: `${name} unlocked`, impact: ["The count of failed sign-ins starts again.", "Make sure that the failed attempts were their own."] },
    reset: {
      path: "reset-code", title: `Reset the code of ${name}?`, confirmLabel: "Reset code", danger: true, reasonLabel: "How you confirmed that it is them", done: `Code of ${name} reset`,
      impact: ["Their authenticator stops working and their sessions end.", "They set up a new one at the next sign-in, after their password.", "They are told by email."],
    },
  };
  const { path, done, ...dialog } = texts[action];
  return (
    <ConfirmDialog
      {...dialog}
      open
      onOpenChange={close}
      reason
      onConfirm={async ({ reason }) => {
        await refreshOnConflict(api("POST", `operators/${admin.id}/${path}`, { body: { version: admin.version, reason } }), refresh);
        toast(done);
        void refresh();
      }}
    />
  );
}

/** Roles that the signed-in administrator may not give are shown with the reason and cannot be chosen. */
function RoleSelect({ error, except }: { error: string | undefined; except?: string }) {
  const { me, can } = useSession();
  const roles = useRoles();
  const refusal = (role: Schema["OperatorRole"]) => {
    if (holdsMore(role, can)) return "holds more than your role";
    return role.builtIn && role.name === "Super Admin" && me.role !== "Super Admin" ? "only a Super Admin can give it" : undefined;
  };
  if (roles.isError && !roles.data) return <ErrorState error={roles.error} onRetry={() => roles.refetch()} retrying={roles.isFetching} />;
  return (
    <SelectField key={roles.data ? "roles" : "loading"} label="Role" name="roleId" required defaultValue="" disabled={!roles.data} error={error} hint="Give the smallest role that covers their work.">
      <option value="">{roles.data ? "Choose a role" : "Loading roles…"}</option>
      {roles.data?.data
        .filter(({ id }) => id !== except)
        .map((role) => (
          <option key={role.id} value={role.id} disabled={refusal(role) !== undefined}>
            {role.name}
            {refusal(role) && ` (${refusal(role)})`}
          </option>
        ))}
    </SelectField>
  );
}

function RoleDialog({ admin, close }: { admin: Admin; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const form = useForm(
    (values) => ({ ...required(values, { roleId: "Choose a role." }), ...((values.reason?.trim().length ?? 0) < 10 && { reason: "Write at least 10 characters." }) }),
    async ({ roleId, reason = "" }) => {
      const { data } = await refreshOnConflict(api<Schema["OperatorResponse"]>("PUT", `operators/${admin.id}/role`, { body: { version: admin.version, roleId, reason: reason.trim() } }), refresh);
      toast("Role changed", { detail: `${data.name}: ${data.role.name}` });
      close();
      void refresh();
    },
  );
  return (
    <Dialog open onOpenChange={close} title={`Change the role of ${admin.name}`} description={`Now: ${admin.role.name}.`}>
      <form method="post" noValidate onSubmit={form.onSubmit}>
        <div className="modal-body">
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          <RoleSelect error={form.errors.roleId} except={admin.role.id} />
          <TextArea label="Reason" name="reason" required maxLength={500} hint="At least 10 characters. Saved to the audit log." error={form.errors.reason} />
          <Callout tone="warning">Works from their next request on. Their sessions stay open.</Callout>
        </div>
        <footer className="modal-foot">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Saving…">
            Change role
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

export function InviteDialog({ close }: { close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  const form = useForm(
    (values) => required(values, { name: "Enter their name.", email: "Enter their work email.", roleId: "Choose a role." }),
    async ({ name = "", email = "", roleId }) => {
      const { data } = await api<Schema["OperatorResponse"]>("POST", "operators", { body: { name: name.trim(), email: email.trim(), roleId } });
      toast("Invitation sent", { detail: `${data.email}. The link works once, for 72 hours.` });
      close();
      void refresh();
    },
  );
  return (
    <Dialog open onOpenChange={close} title="Invite an administrator" description="Platform administrators are added by invitation only.">
      <form method="post" noValidate onSubmit={form.onSubmit}>
        <div className="modal-body">
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          <TextField label="Full name" name="name" required maxLength={80} autoComplete="off" error={form.errors.name} />
          <TextField label="Work email" name="email" type="email" required maxLength={254} autoComplete="off" error={form.errors.email} />
          <RoleSelect error={form.errors.roleId} />
        </div>
        <footer className="modal-foot">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Sending…">
            Send invitation
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

export function EndSessionDialog({ session, close }: { session: Schema["OperatorSessionEntry"]; close: () => void }) {
  const refresh = useRefresh();
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title="End this session?"
      confirmLabel="End session"
      danger
      impact={[`${session.operator.name} is signed out of ${deviceName(session.device)} at once.`, "They can sign in again. Suspend them to keep them out."]}
      onConfirm={async () => {
        await api("DELETE", `operator-sessions/${session.id}`);
        toast("Session ended");
        void refresh();
      }}
    />
  );
}
