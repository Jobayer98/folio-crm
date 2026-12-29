"use client";
import { PasswordField, TextArea, TextField } from "../../components/fields";
import { ConfirmDialog, Dialog, useToast } from "../../components/overlays";
import { Button, Callout, FailureCallout } from "../../components/ui";
import { ApiFailure, api } from "../../lib/api";
import { plural } from "../../lib/format";
import { required, useForm } from "../../lib/form";
import { type ProviderDetail, useRefresh } from "./data";

type Close = () => void;

/** New credentials: the client ID and its secret, or the secret alone. They are tested before they are kept (BR-OPS-032). */
export function CredentialsDialog({ provider, whole, close }: { provider: ProviderDetail; whole: boolean; close: Close }) {
  const refresh = useRefresh();
  const toast = useToast();
  const { code, name, version, connectedBusinesses } = provider;
  const field = whole ? "clientSecret" : "secret";
  const secretLabel = code === "stripe" ? "New API key" : whole ? "Client secret" : "New client secret";
  const form = useForm(
    (values) => ({
      ...required(values, { ...(whole && { clientId: "Enter the client ID." }), [field]: "Enter the secret." }),
      ...((values.reason?.trim().length ?? 0) < 10 && { reason: "Write at least 10 characters." }),
    }),
    async ({ clientId = "", reason = "", ...values }) => {
      const secret = { [field]: (values[field] ?? "").trim(), reason: reason.trim(), version };
      try {
        await api("POST", `providers/${code}/${whole ? "configure" : "rotate-secret"}`, { body: whole ? { ...secret, clientId: clientId.trim() } : secret });
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 409) void refresh();
        throw error;
      }
      toast(whole ? "Credentials saved" : "Secret replaced", { detail: `${name} accepted them. They are in use now.` });
      close();
      void refresh();
    },
  );
  return (
    <Dialog open onOpenChange={close} title={whole ? `Configure ${name}` : `Replace the secret of ${name}`} description={`Folio asks ${name} first and saves only what it accepts. Until then the current credentials stay in use.`}>
      <form method="post" noValidate onSubmit={form.onSubmit}>
        <div className="modal-body">
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          {whole && (
            <>
              <TextField label="Client ID" name="clientId" required maxLength={255} autoComplete="off" spellCheck={false} defaultValue={provider.clientId ?? ""} error={form.errors.clientId} />
              {provider.clientId && (connectedBusinesses ?? 0) > 0 && (
                <Callout tone="warning">
                  Another client ID ends the access that people gave to the current one: the connections of {plural(connectedBusinesses ?? 0, "business", "businesses")} must sign in again. A new secret for the same ID does not.
                </Callout>
              )}
            </>
          )}
          <PasswordField label={secretLabel} name={field} required maxLength={512} autoComplete="new-password" spellCheck={false} hint="It cannot be read again after saving." error={form.errors[field]} />
          <TextArea label="Reason" name="reason" required maxLength={500} hint="At least 10 characters. Saved to the audit log." error={form.errors.reason} />
        </div>
        <footer className="modal-foot">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Testing…">
            Test and save
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

/** Switching a provider off for everyone, or on again. */
export function SwitchDialog({ provider, close }: { provider: ProviderDetail; close: Close }) {
  const refresh = useRefresh();
  const toast = useToast();
  const { code, name, enabled, version, connectedBusinesses } = provider;
  const businesses = plural(connectedBusinesses ?? 0, "business", "businesses");
  return (
    <ConfirmDialog
      open
      onOpenChange={close}
      title={enabled ? `Switch ${name} off?` : `Switch ${name} on?`}
      confirmLabel={enabled ? "Switch off" : "Switch on"}
      danger={enabled}
      reason
      impact={
        enabled
          ? [`${businesses} connected to it: reading and sending through ${name} stop at once.`, "Its webhooks are refused, and nobody can connect to it.", "Connections and their settings stay, and go on once it is on again."]
          : [`The connections of ${businesses} go on from where they stopped, within about five minutes.`, "Its webhooks are accepted again, and people can connect to it.", "Emails that failed meanwhile are not sent by themselves; people can send them again."]
      }
      onConfirm={async ({ reason }) => {
        try {
          await api("POST", `providers/${code}/enabled`, { body: { version, enabled: !enabled, reason } });
        } catch (error) {
          if (error instanceof ApiFailure && error.status === 409) await refresh();
          throw error;
        }
        void refresh();
        toast(enabled ? `${name} is off` : `${name} is on`);
      }}
    />
  );
}
