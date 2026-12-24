"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, KeyRound } from "lucide-react";
import { type FormEvent, useState } from "react";
import { PasswordField, Switch, TextField } from "../../components/fields";
import { ConfirmDialog, Dialog, useToast } from "../../components/overlays";
import { Avatar, Badge, Button, ErrorState, FailureCallout, KeyValues, LinkTabs, Loading, PageHeader, Panel, Skeleton, State } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { actionLabel, dateTime, deviceName, relative } from "../../lib/format";
import { required, useForm } from "../../lib/form";
import { PasswordRules, newPasswordErrors } from "../../components/password-rules";
import { Page, useSession } from "../shell/public";

type Me = Schema["OperatorMe"];

/** The signed-in operator's own account. */
export function AccountPage({ tab }: { tab: "profile" | "preferences" }) {
  const { me } = useSession();
  const profile = tab === "profile";
  return (
    <Page title={profile ? "My profile" : "Account settings"} {...(profile ? {} : { parent: { label: "My profile", href: "/account" } })}>
      <PageHeader title={me.name} description={me.email} leading={<Avatar name={me.name} size="lg" />} />
      <LinkTabs
        label="Account sections"
        current={profile ? "/account" : "/account/preferences"}
        tabs={[
          { href: "/account", label: "Profile" },
          { href: "/account/preferences", label: "Account settings" },
        ]}
      />
      {profile ? <Profile me={me} /> : <Preferences me={me} />}
    </Page>
  );
}

function Profile({ me }: { me: Me }) {
  const { can } = useSession();
  return (
    <div className="grid cols-main align-start">
      <div className="stack">
        {/* A saved change arrives with a new version, and the fields start again from it. */}
        <ProfileForm key={me.version} me={me} />
        {can("audit.view") && <RecentActions operatorId={me.id} />}
      </div>
      <div className="stack">
        <Security me={me} />
        <Sessions />
      </div>
    </div>
  );
}

function ProfileForm({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm(
    (values) => required(values, { name: "Enter your name." }),
    async ({ name = "", jobTitle = "" }) => {
      const answer = await api<Schema["OperatorMeResponse"]>("PATCH", "me", { body: { version: me.version, name: name.trim(), jobTitle: jobTitle.trim() || null } });
      client.setQueryData(["me"], answer);
      toast("Profile saved");
    },
  );
  return (
    <form method="post" noValidate onSubmit={form.onSubmit}>
      <Panel
        title="Profile"
        footer={
          <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Saving…">
            Save profile
          </Button>
        }
      >
        <div className="stack">
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          <div className="form-grid">
            <TextField label="Full name" name="name" required maxLength={80} defaultValue={me.name} autoComplete="name" error={form.errors.name} />
            <TextField label="Job title" name="jobTitle" maxLength={80} defaultValue={me.jobTitle ?? ""} autoComplete="organization-title" error={form.errors.jobTitle} />
            <TextField label="Work email" name="email" type="email" readOnly defaultValue={me.email} hint="It cannot be changed here." className="full" />
          </div>
        </div>
      </Panel>
    </form>
  );
}

function RecentActions({ operatorId }: { operatorId: string }) {
  const query = useQuery({
    queryKey: ["my-actions", operatorId],
    queryFn: ({ signal }) => api<Schema["OperatorAuditListResponse"]>("GET", `audit?operatorId=${operatorId}&limit=8`, { signal }),
  });
  return (
    <Panel title="My recent actions">
      {query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !query.data ? (
        <Loading>
          {[60, 48, 66].map((width) => (
            <Skeleton key={width} width={`${width}%`} />
          ))}
        </Loading>
      ) : query.data.data.length === 0 ? (
        <State icon={History} title="Nothing yet">
          What you do appears here.
        </State>
      ) : (
        <ul className="stack-sm">
          {query.data.data.map((entry) => (
            <li key={entry.id} className="row between small">
              <span className="grow">{actionLabel(entry.action)}</span>
              <span className="xsmall muted">{dateTime(entry.occurredAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Security({ me }: { me: Me }) {
  const [changing, setChanging] = useState(false);
  return (
    <>
      <Panel
        title="Security"
        footer={
          <Button small onClick={() => setChanging(true)}>
            Change password
          </Button>
        }
      >
        <KeyValues
          pairs={[
            ["Role", me.role],
            [
              "Sign-in code",
              <Badge key="code" tone="success" icon={KeyRound}>
                On
              </Badge>,
            ],
          ]}
        />
      </Panel>
      <Dialog open={changing} onOpenChange={setChanging} title="Change password" description="Your other sessions are signed out. This one stays.">
        <PasswordForm close={() => setChanging(false)} />
      </Dialog>
    </>
  );
}

function PasswordForm({ close }: { close: () => void }) {
  const [password, setPassword] = useState("");
  const client = useQueryClient();
  const toast = useToast();
  const form = useForm(
    (values) => ({ ...required(values, { currentPassword: "Enter your current password." }), ...newPasswordErrors(values) }),
    async ({ currentPassword, password: next }) => {
      await api("POST", "me/password", { body: { currentPassword, password: next } });
      await client.invalidateQueries({ queryKey: ["my-sessions"] });
      close();
      toast("Password changed", { detail: "Your other sessions were signed out." });
    },
  );
  return (
    <form method="post" noValidate onSubmit={form.onSubmit}>
      <div className="modal-body">
        {form.failed !== undefined && <FailureCallout error={form.failed} />}
        <PasswordField label="Current password" name="currentPassword" required autoComplete="current-password" error={form.errors.currentPassword} />
        <PasswordField label="New password" name="password" required autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} error={form.errors.password} />
        <PasswordRules value={password} />
        <PasswordField label="Repeat new password" name="confirm" required autoComplete="new-password" error={form.errors.confirm} />
      </div>
      <footer className="modal-foot">
        <Button onClick={close}>Cancel</Button>
        <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Saving…">
          Change password
        </Button>
      </footer>
    </form>
  );
}

function Sessions() {
  const client = useQueryClient();
  const toast = useToast();
  const [ending, setEnding] = useState<Schema["OperatorSession"]>();
  const query = useQuery({ queryKey: ["my-sessions"], queryFn: ({ signal }) => api<Schema["OperatorSessionListResponse"]>("GET", "me/sessions", { signal }) });
  return (
    <Panel title="My sessions" flush>
      {query.isError && !query.data ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />
      ) : !query.data ? (
        <div className="panel-body">
          <Loading>
            <Skeleton width="70%" />
            <Skeleton width="50%" />
          </Loading>
        </div>
      ) : (
        <ul className="list">
          {query.data.data.map((session) => (
            <li key={session.id}>
              <span className="grow">
                <span className="medium">{deviceName(session.device)}</span>
                <br />
                <span className="xsmall muted">
                  {session.ip ?? "Unknown address"} · {session.current ? "now" : relative(session.lastSeenAt)}
                </span>
              </span>
              {session.current ? (
                <Badge tone="info">This session</Badge>
              ) : (
                <Button small onClick={() => setEnding(session)} aria-label={`End session on ${deviceName(session.device)}`}>
                  End
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={ending !== undefined}
        onOpenChange={() => setEnding(undefined)}
        title="End this session?"
        confirmLabel="End session"
        danger
        impact={["That device is signed out of the platform admin at once.", "If you do not know the device, change your password too."]}
        onConfirm={async () => {
          await api("DELETE", `me/sessions/${ending?.id}`);
          await client.invalidateQueries({ queryKey: ["my-sessions"] });
          toast("Session ended");
        }}
      />
    </Panel>
  );
}

const notices = [
  { name: "incidents", label: "Incidents", detail: "When an incident opens or ends" },
  { name: "accessDecisions", label: "Support access decisions", detail: "When an owner approves or denies my request" },
  { name: "weeklySummary", label: "Weekly summary", detail: "Every Monday morning" },
] as const;

function Preferences({ me }: { me: Me }) {
  const client = useQueryClient();
  const toast = useToast();
  const save = useMutation({
    mutationFn: (preferences: Schema["OperatorPreferences"]) => api<Schema["OperatorMeResponse"]>("PUT", "me/preferences", { body: preferences }),
    onSuccess: (answer) => {
      client.setQueryData(["me"], answer);
      toast("Preferences saved");
    },
  });
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (save.isPending) return;
    const data = new FormData(event.currentTarget);
    save.mutate({ incidents: data.has("incidents"), accessDecisions: data.has("accessDecisions"), weeklySummary: data.has("weeklySummary") });
  };
  return (
    <form method="post" noValidate onSubmit={onSubmit}>
      <Panel
        title="Email me about"
        footer={
          <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
            Save preferences
          </Button>
        }
      >
        <div className="stack">
          {save.isError && <FailureCallout error={save.error} />}
          {notices.map(({ name, label, detail }) => (
            <div key={name} className="row between">
              <div>
                <div className="medium small">{label}</div>
                <div className="xsmall muted">{detail}</div>
              </div>
              <Switch name={name} label={label} defaultChecked={me.preferences[name]} />
            </div>
          ))}
        </div>
      </Panel>
    </form>
  );
}
