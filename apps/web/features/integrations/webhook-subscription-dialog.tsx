"use client";
import { type WebhookEvent, createWebhookSubscriptionInput } from "@folio/contracts/integrations";
import { type RefObject, useState } from "react";
import { CopyField } from "../../components/shared/copy-field";
import { ErrorState } from "../../components/shared/error-state";
import { FormField } from "../../components/shared/form-field";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Dialog, DialogClose, DialogContent, DialogFooter } from "../../components/ui/dialog";
import { ApiFailure, failureMessage, failureReference, useWorkspaceId } from "../tenancy/public";
import { integrationsApi, type Webhook, type WebhookSecret } from "./api";
import { webhookEventLabel } from "./labels";
import { useIntegrationsCommand } from "./queries";

type FormErrors = { url?: string | undefined; events?: string | undefined };

/** New webhook, then its signing secret once; or another address or other events for one there is. */
export function WebhookDialog({
  webhook,
  available,
  returnFocusTo,
  onClose,
  onDone,
}: {
  /** The one to change, as it was when the dialog opened; none for a new one. */
  webhook?: Webhook;
  available: readonly WebhookEvent[];
  returnFocusTo?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const workspaceId = useWorkspaceId();
  const [url, setUrl] = useState(webhook?.url ?? "");
  const [chosen, setChosen] = useState<ReadonlySet<WebhookEvent>>(new Set(webhook?.events));
  const [errors, setErrors] = useState<FormErrors>({});
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [created, setCreated] = useState<WebhookSecret | null>(null);
  const [stored, setStored] = useState(false);
  const save = useIntegrationsCommand(workspaceId, async (input: { url: string; events: WebhookEvent[] }) => {
    if (!webhook) return integrationsApi.createSubscription(workspaceId, input, idempotencyKey);
    await integrationsApi.updateSubscription(workspaceId, webhook.id, { expectedVersion: webhook.version, ...input });
    return null;
  });
  const locked = save.isPending || (created?.signingSecret != null && !stored);
  // An event it already has stays in the list, though this server does not send it now.
  const events = [...available, ...(webhook?.events ?? []).filter((event) => !available.includes(event))];
  const inFields = save.error instanceof ApiFailure && (save.error.details.url || save.error.details.events);

  const close = () => {
    if (locked) return;
    if (created) onDone("Webhook created");
    onClose();
  };

  function submit() {
    const parsed = createWebhookSubscriptionInput.safeParse({ url, events: events.filter((event) => chosen.has(event)) });
    if (!parsed.success) {
      const first = (field: string) => parsed.error.issues.find((issue) => issue.path[0] === field)?.message;
      setErrors({ url: first("url"), events: first("events") });
      return;
    }
    setErrors({});
    save.mutate(parsed.data, {
      onSuccess: (result) => {
        if (result) return setCreated(result);
        onDone("Webhook changed");
        onClose();
      },
      onError: (error) => {
        if (error instanceof ApiFailure) setErrors({ url: error.details.url, events: error.details.events });
      },
    });
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        title={created ? "Store the signing secret now" : webhook ? "Edit webhook" : "New webhook"}
        description={
          created
            ? "It is shown only once. If you lose it, delete this webhook and create a new one."
            : "Folio sends the events you choose to this address as they happen."
        }
        onEscapeKeyDown={(event) => locked && event.preventDefault()}
        onPointerDownOutside={(event) => locked && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (!returnFocusTo?.current) return;
          event.preventDefault();
          returnFocusTo.current.focus();
        }}
      >
        {created ? (
          <div className="grid gap-5">
            {created.signingSecret ? (
              <>
                <CopyField
                  id="webhook-secret"
                  label="Signing secret"
                  value={created.signingSecret}
                  hint="Your system uses it to check the Folio-Signature header, so that it accepts only messages from Folio."
                />
                <label htmlFor="webhook-secret-stored" className="flex items-center gap-2 text-sm text-ink">
                  <Checkbox id="webhook-secret-stored" checked={stored} onCheckedChange={(value) => setStored(value === true)} />
                  I have stored the secret somewhere safe
                </label>
              </>
            ) : (
              <p role="alert" className="m-0 text-sm text-ink">
                The webhook was created, but the answer with its signing secret was lost. Delete it and create a new one.
              </p>
            )}
            <DialogFooter>
              <Button variant="primary" disabled={locked} onClick={close}>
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
              submit();
            }}
          >
            <FormField
              id="webhook-url"
              label="HTTPS address"
              type="url"
              inputMode="url"
              autoComplete="off"
              required
              value={url}
              maxLength={2048}
              placeholder="https://example.com/hooks/folio"
              disabled={save.isPending}
              onChange={(event) => {
                setUrl(event.target.value);
                setErrors((current) => ({ ...current, url: undefined }));
              }}
              hint="From the app or system that will receive the events."
              error={errors.url}
            />
            <fieldset
              disabled={save.isPending}
              aria-describedby={errors.events ? "webhook-events-error" : "webhook-events-hint"}
              className="m-0 grid min-w-0 gap-2 border-0 p-0"
            >
              <legend className="label-required mb-1.5 p-0 text-meta font-medium text-ink">Events</legend>
              <div className="grid gap-x-4 gap-y-2.5 rounded-control border border-border-subtle px-3 py-3 sm:grid-cols-2">
                {events.map((event) => (
                  <label key={event} htmlFor={`webhook-event-${event}`} className="flex min-w-0 items-start gap-2 text-sm text-ink">
                    <Checkbox
                      id={`webhook-event-${event}`}
                      className="mt-0.5"
                      checked={chosen.has(event)}
                      disabled={save.isPending}
                      onCheckedChange={(value) => {
                        setErrors((current) => ({ ...current, events: undefined }));
                        setChosen((current) => {
                          const next = new Set(current);
                          if (value === true) next.add(event);
                          else next.delete(event);
                          return next;
                        });
                      }}
                    />
                    <span className="grid min-w-0">
                      <span>{webhookEventLabel[event]}</span>
                      <span className="font-mono text-xs text-ink-muted">{event}</span>
                    </span>
                  </label>
                ))}
              </div>
              {errors.events ? (
                <span role="alert" id="webhook-events-error" className="text-meta text-danger">
                  {errors.events}
                </span>
              ) : (
                <span id="webhook-events-hint" className="text-meta text-ink-subtle">
                  Each message holds the whole record, whoever owns it.
                </span>
              )}
            </fieldset>
            {save.error && !inFields && (
              <ErrorState
                message={
                  save.error instanceof ApiFailure && save.error.code === "VERSION_CONFLICT"
                    ? "Someone changed this webhook while you were editing. Close this window and open it again."
                    : failureMessage(save.error)
                }
                requestId={failureReference(save.error)}
              />
            )}
            <DialogFooter>
              <DialogClose asChild>
                <Button disabled={save.isPending}>Cancel</Button>
              </DialogClose>
              <Button type="submit" variant="primary" pending={save.isPending} pendingLabel={webhook ? "Saving…" : "Creating…"}>
                {webhook ? "Save" : "Create webhook"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
