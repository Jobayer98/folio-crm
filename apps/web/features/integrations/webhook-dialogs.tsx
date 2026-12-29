"use client";
import { createWebhookInput, updateConnectionInput } from "@folio/contracts/integrations";
import { useEffect, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage, useWorkspaceId } from "../tenancy/public";
import { integrationsApi, type ConnectionDetail } from "./api";
import { CopyField } from "../../components/shared/copy-field";
import { useIntegrationsCommand } from "./queries";

const errorOf = (error: unknown) =>
  error ? <ErrorState message={failureMessage(error)} requestId={error instanceof ApiFailure ? error.requestId : undefined} /> : null;

/** The secret, shown once, with the address it signs for. Closing needs the member to say they stored it. */
function SecretStep({
  secret,
  address,
  note,
  stored,
  onStored,
}: {
  secret: string;
  address?: string;
  note: string;
  stored: boolean;
  onStored: (stored: boolean) => void;
}) {
  return (
    <div className="grid gap-4">
      {address && <CopyField id="webhook-address" label="Address" value={address} />}
      <CopyField id="webhook-secret" label="Signing secret" value={secret} hint={note} />
      <label htmlFor="secret-stored" className="flex items-center gap-2 text-sm text-ink">
        <Checkbox id="secret-stored" checked={stored} onCheckedChange={(value) => onStored(value === true)} />
        I have stored the secret somewhere safe
      </label>
    </div>
  );
}

/** New custom webhook: a name, then the address and the signing secret, once (Integrations §J). */
export function CreateWebhookDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  const workspaceId = useWorkspaceId();
  const [name, setName] = useState("");
  const [fieldError, setFieldError] = useState<string>();
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [created, setCreated] = useState<{ connection: ConnectionDetail; secret: string } | null>(null);
  const [stored, setStored] = useState(false);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const save = useIntegrationsCommand(workspaceId, (body: { displayName: string }) => integrationsApi.createWebhook(workspaceId, body, key));
  const locked = save.isPending || (created !== null && !stored);
  const close = (next: boolean) => {
    if (!next && locked) return;
    onOpenChange(next);
    if (!next) {
      if (created) onDone(`${created.connection.displayName} created`);
      setName("");
      setFieldError(undefined);
      setCreated(null);
      setStored(false);
      setKey(crypto.randomUUID());
      save.reset();
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={created ? "Store the signing secret" : "New custom webhook"}
        description={
          created
            ? "This is the only time the secret is shown. Your system signs every request with it."
            : "Folio creates an address and a signing secret for your system to send enquiries to."
        }
        onEscapeKeyDown={(event) => locked && event.preventDefault()}
        onPointerDownOutside={(event) => locked && event.preventDefault()}
      >
        {created ? (
          <div className="grid gap-5">
            <SecretStep
              secret={created.secret}
              address={`${origin}${created.connection.intakePath ?? ""}`}
              note="Shown only once. If it is lost, issue a new one from the connection page."
              stored={stored}
              onStored={setStored}
            />
            <DialogFooter>
              <Button variant="primary" disabled={!stored} onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form
            noValidate
            className="grid gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const parsed = createWebhookInput.safeParse({ displayName: name });
              if (!parsed.success) {
                setFieldError(parsed.error.issues[0]?.message);
                return;
              }
              setFieldError(undefined);
              save.mutate(parsed.data, {
                onSuccess: (result) => {
                  if (result.signingSecret) setCreated({ connection: result.connection, secret: result.signingSecret });
                  else close(false);
                },
                onError: (error) => {
                  if (error instanceof ApiFailure && error.details.displayName) setFieldError(error.details.displayName);
                },
              });
            }}
          >
            <FormField
              id="webhook-name"
              label="Name"
              required
              value={name}
              maxLength={200}
              placeholder="Website enquiry form"
              disabled={save.isPending}
              onChange={(event) => setName(event.target.value)}
              hint="Where the enquiries come from, so you can tell connections apart."
              error={fieldError}
            />
            {!(save.error instanceof ApiFailure && save.error.details.displayName) && errorOf(save.error)}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={save.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Creating…">
                Create webhook
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RenameDialog({
  connection,
  open,
  onOpenChange,
  onDone,
}: {
  connection: ConnectionDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  // Null until something is typed, so that the field shows the name as it is now, whoever changed it.
  const [typed, setTyped] = useState<string | null>(null);
  const name = typed ?? connection.displayName;
  const [fieldError, setFieldError] = useState<string>();
  const save = useIntegrationsCommand(workspaceId, (displayName: string) =>
    integrationsApi.rename(workspaceId, connection.id, { expectedVersion: connection.version, displayName }),
  );
  const close = (next: boolean) => {
    if (save.isPending) return;
    onOpenChange(next);
    if (!next) {
      setTyped(null);
      setFieldError(undefined);
      save.reset();
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent title="Rename connection">
        <form
          noValidate
          className="grid gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = updateConnectionInput.safeParse({ expectedVersion: connection.version, displayName: name });
            if (!parsed.success) {
              setFieldError(parsed.error.issues.find((issue) => issue.path[0] === "displayName")?.message);
              return;
            }
            setFieldError(undefined);
            save.mutate(parsed.data.displayName, {
              onSuccess: (renamed) => {
                onDone(`Renamed to ${renamed.displayName}`);
                close(false);
              },
            });
          }}
        >
          <FormField
            id="connection-name"
            label="Name"
            required
            value={name}
            maxLength={200}
            disabled={save.isPending}
            onChange={(event) => setTyped(event.target.value)}
            error={fieldError}
          />
          {errorOf(save.error)}
          <DialogFooter>
            <DialogClose asChild>
              <Button disabled={save.isPending}>Cancel</Button>
            </DialogClose>
            <Button type="submit" variant="primary" pending={save.isPending} pendingLabel="Saving…">
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** States the consequence first; the new secret is then shown once, like at creation. */
export function RotateSecretDialog({
  connection,
  open,
  onOpenChange,
  onDone,
  zoneFormat,
}: {
  connection: ConnectionDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (message: string) => void;
  zoneFormat: (iso: string) => string;
}) {
  const workspaceId = useWorkspaceId();
  const [result, setResult] = useState<{ secret: string; until: string } | null>(null);
  const [stored, setStored] = useState(false);
  const save = useIntegrationsCommand(workspaceId, () => integrationsApi.rotate(workspaceId, connection.id, { expectedVersion: connection.version }));
  const locked = save.isPending || (result !== null && !stored);
  const close = (next: boolean) => {
    if (!next && locked) return;
    onOpenChange(next);
    if (!next) {
      if (result) onDone("New signing secret issued");
      setResult(null);
      setStored(false);
      save.reset();
    }
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title={result ? "Store the new signing secret" : "Rotate the signing secret?"}
        description={
          result
            ? `The previous secret keeps working until ${zoneFormat(result.until)}. Update your system before then.`
            : "Folio issues a new secret. The current one keeps working for 24 hours, so you can update your system without losing enquiries."
        }
        onEscapeKeyDown={(event) => locked && event.preventDefault()}
        onPointerDownOutside={(event) => locked && event.preventDefault()}
      >
        {result ? (
          <div className="grid gap-5">
            <SecretStep secret={result.secret} note="Shown only once." stored={stored} onStored={setStored} />
            <DialogFooter>
              <Button variant="primary" disabled={!stored} onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="grid gap-5">
            {errorOf(save.error)}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={save.isPending}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                pending={save.isPending}
                pendingLabel="Rotating…"
                onClick={() =>
                  save.mutate(undefined, { onSuccess: (rotated) => setResult({ secret: rotated.signingSecret, until: rotated.previousValidUntil }) })
                }
              >
                Rotate secret
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
