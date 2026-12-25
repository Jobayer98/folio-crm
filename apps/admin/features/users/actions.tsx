"use client";
import { ArrowRight, Ban, CirclePlay, LockOpen, MonitorX, Send } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog, type ConfirmProps, type MenuEntry, useToast } from "../../components/overlays";
import { ApiFailure, type Schema, api, failureText } from "../../lib/api";
import { deviceName, plural } from "../../lib/format";
import { useSession } from "../shell/public";
import { type User, useRefresh } from "./data";

const actions = {
  unlock: { label: "Unlock", icon: LockOpen },
  enable: { label: "Enable user", icon: CirclePlay },
  resend: { label: "Resend verification", icon: Send },
  end: { label: "End all sessions", icon: MonitorX },
  disable: { label: "Disable user", icon: Ban, danger: true },
} as const;
type Action = keyof typeof actions;

function possible({ status, verified, sessions }: User): Action[] {
  return [
    ...(status === "LOCKED" ? (["unlock"] as const) : []),
    ...(status === "DISABLED" ? (["enable"] as const) : []),
    ...(!verified && status !== "DISABLED" ? (["resend"] as const) : []),
    ...(sessions > 0 ? (["end"] as const) : []),
    ...(status === "DISABLED" ? [] : (["disable"] as const)),
  ];
}

/** Someone else may have changed the user meanwhile: the page shows it before the dialog says so. */
function useChange() {
  const refresh = useRefresh();
  return async (work: Promise<unknown>) => {
    try {
      await work;
      void refresh();
    } catch (error) {
      if (error instanceof ApiFailure && (error.status === 409 || error.status === 404)) await refresh();
      throw error;
    }
  };
}

/** What may be done to a user now, as menu entries, and the dialog of what was chosen. */
export function useUserActions() {
  const { can } = useSession();
  const change = useChange();
  const toast = useToast();
  const [chosen, setChosen] = useState<{ action: Exclude<Action, "resend">; user: User }>();

  async function run(action: Action, user: User) {
    if (action !== "resend") return setChosen({ action, user });
    try {
      await change(api("POST", `users/${user.id}/resend-verification`));
      toast("Verification email sent", { detail: `The link before it no longer works. ${user.email}` });
    } catch (error) {
      toast("Verification email not sent", { tone: "danger", detail: failureText(error) });
    }
  }
  const entries = (user: User): Array<Exclude<MenuEntry, "separator">> =>
    can("users.manage") ? possible(user).map((action) => ({ ...actions[action], onSelect: () => void run(action, user) })) : [];
  const menu = (user: User): MenuEntry[] => {
    const own = entries(user);
    return [{ label: "View profile", icon: ArrowRight, href: `/users/${user.id}` }, ...(own.length ? (["separator", ...own] as const) : [])];
  };
  const dialog = chosen && <StateDialog {...chosen} close={() => setChosen(undefined)} />;
  return { entries, menu, dialog };
}

function StateDialog({ action, user, close }: { action: Exclude<Action, "resend">; user: User; close: () => void }) {
  const change = useChange();
  const toast = useToast();
  const { id, name, businesses, sessions } = user;
  const open = plural(sessions, "open session");
  const texts: Record<typeof action, Pick<ConfirmProps, "title" | "confirmLabel" | "impact" | "danger" | "reasonLabel"> & { path: string; done: string }> = {
    disable: {
      path: "disable", title: `Disable ${name}?`, confirmLabel: "Disable user", danger: true, reasonLabel: "Who asked, and why", done: `${name} disabled`,
      impact: [
        businesses ? `Sign-in is closed for every business they work in (${businesses}).` : "They can no longer sign in.",
        sessions ? `${open} ${sessions === 1 ? "ends" : "end"} within a minute.` : "They are not signed in now.",
        "Memberships and the records they own are kept, and they still take up a seat.",
      ],
    },
    enable: { path: "enable", title: `Enable ${name}?`, confirmLabel: "Enable user", reasonLabel: "Why access is being restored", done: `${name} enabled`, impact: ["They can sign in again with the password they had.", "Their memberships are as they were."] },
    unlock: { path: "unlock", title: `Unlock ${name}?`, confirmLabel: "Unlock", reasonLabel: "How you know that it is them", done: `${name} unlocked`, impact: ["The count of failed sign-ins starts again.", "They can also unlock themselves with “Forgot password?”."] },
    end: { path: "end-sessions", title: `End all sessions of ${name}?`, confirmLabel: "End all sessions", danger: true, done: `Sessions of ${name} ended`, impact: [`${open} ${sessions === 1 ? "is" : "are"} signed out within a minute.`, "Their password stays the same, so they can sign in again."] },
  };
  const { path, done, ...dialog } = texts[action];
  return (
    <ConfirmDialog
      {...dialog}
      open
      onOpenChange={close}
      reason
      onConfirm={async ({ reason }) => {
        await change(api("POST", `users/${id}/${path}`, { body: { reason } }));
        toast(done);
      }}
    />
  );
}

export function EndSessionDialog({ user, session, close }: { user: Pick<User, "id" | "name">; session: Schema["OperatorUserSession"]; close: () => void }) {
  const change = useChange();
  const toast = useToast();
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title="End this session?"
      confirmLabel="End session"
      danger
      impact={[`${user.name} is signed out of ${deviceName(session.device)} within a minute.`, "Other sessions and the password stay as they are."]}
      onConfirm={async () => {
        await change(api("DELETE", `users/${user.id}/sessions/${session.id}`));
        toast("Session ended");
      }}
    />
  );
}
