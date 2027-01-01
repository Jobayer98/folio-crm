"use client";
import { type SettingsSection, isSensitive, settingsChanges, settingsPermission } from "@folio/contracts/platform-settings";
import { Lock, MailCheck, ShieldAlert } from "lucide-react";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLeaveGuard } from "../../components/leave-guard";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { Badge, Button, Callout, FailureCallout, Panel } from "../../components/ui";
import { ApiFailure, type Schema, api } from "../../lib/api";
import { relative } from "../../lib/format";
import { useSession } from "../shell/public";
import { type Settings, useKeep } from "./data";
import { type Fields, type Problems, effects, fieldsOf, isDirty, read, sections } from "./form";
import { SectionFields } from "./section-fields";

const refusedFields = (error: unknown): Problems | undefined => {
  if (!(error instanceof ApiFailure) || error.code !== "INVALID_INPUT") return undefined;
  const { reason: _, ...fields } = error.details;
  return Object.keys(fields).length > 0 ? fields : undefined;
};
const usable = (element: Element | null | undefined): element is HTMLElement => element instanceof HTMLElement && element !== document.body && element.isConnected && !element.matches(":disabled");
const isConflict = (error: unknown) => error instanceof ApiFailure && error.code === "VERSION_CONFLICT";

/**
 * One section. It starts from the values as first read, so that a later change by someone else is a conflict and is not
 * overwritten; while nothing is typed, newer values simply take their place.
 */
export function SectionForm({ section, settings, onReload }: { section: SettingsSection; settings: Settings; onReload: () => Promise<void> }) {
  const { me, can } = useSession();
  const toast = useToast();
  const keep = useKeep();
  const form = useRef<HTMLFormElement>(null);
  const now = settings[section];
  const test = section === "email" ? settings.email.test : null;
  const testing = test?.state === "TESTING";
  const [base, setBase] = useState<{ version: number; values: object }>(now);
  const [fields, setFields] = useState<Fields>(() => fieldsOf(testing ? test.values : now.values));
  const [errors, setErrors] = useState<Problems>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState<"save" | "reload">();
  const [asked, setAsked] = useState<object>();
  const waited = useRef(testing);
  const allowed = can(settingsPermission(section));
  const dirty = isDirty(fields, base.values);
  const guard = useLeaveGuard(dirty && !testing);
  const { title, description } = sections[section];

  const take = (next: { version: number; values: object }) => {
    setBase(next);
    setFields(fieldsOf(next.values));
    setErrors({});
    setFailed(undefined);
  };
  useEffect(() => {
    const accepted = waited.current && test === null;
    waited.current = testing;
    if (now.version === base.version || !(accepted || !dirty)) return;
    take(now);
    if (accepted) toast("Email configuration saved", { detail: "The test email was accepted, so the new values are in use." });
  });

  const reload = useRef<HTMLButtonElement>(null);
  const held = useRef<Element | null>(null);
  const resumes = useRef(false);
  /** What needs the reader now: the first refused field, or the way out of a conflict. */
  const needed = () => form.current?.querySelector<HTMLElement>('[aria-invalid="true"]:enabled') ?? reload.current;
  const place = () => needed() ?? (usable(held.current) ? held.current : form.current);
  // While a change is on its way the fields are disabled, and afterwards the buttons are: both lose the keyboard.
  useLayoutEffect(() => {
    if (!resumes.current || pending) return;
    resumes.current = false;
    if (needed() || !usable(document.activeElement)) place()?.focus();
  });
  const resume = (from: Element | null) => {
    held.current = from;
    resumes.current = true;
  };
  async function send(values: object, reason?: string) {
    const answer = await api<Schema["OperatorSettingsResponse"]>("PUT", `settings/${section}`, { body: { version: base.version, values, ...(reason !== undefined && { reason }) } });
    await keep(answer);
    if (section === "email") {
      waited.current = true;
      toast("Test email on its way", { detail: `To ${me.email}. Until it is accepted, the values before stay in use.` });
    } else {
      take(answer.data[section]);
      toast("Settings saved", { detail: title });
    }
  }
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || testing || !allowed) return;
    resume(document.activeElement);
    setFailed(undefined);
    const result = read(section, fields, settings.yourAddress);
    if ("problems" in result) return setErrors(result.problems);
    setErrors({});
    // Typed differently, and still the same.
    if (settingsChanges({ ...base.values }, { ...result.values }).length === 0) return setFields(fieldsOf(base.values));
    if (isSensitive(section)) return setAsked(result.values);
    setPending("save");
    try {
      await send(result.values);
    } catch (error) {
      setFailed(error);
      setErrors(refusedFields(error) ?? {});
    } finally {
      setPending(undefined);
    }
  }

  const conflict = isConflict(failed);
  const saveLabel = section === "email" ? "Test and save" : `Save ${title.toLowerCase()}`;
  return (
    <>
      {!allowed && (
        <Callout tone="neutral" icon={Lock}>
          Your role can view these settings but not change them.
        </Callout>
      )}
      {conflict ? (
        <Callout
          tone="danger"
          action={
            <Button
              small
              ref={reload}
              pending={pending === "reload"}
              onClick={async () => {
                setPending("reload");
                await onReload();
                setPending(undefined);
              }}
            >
              Load the latest
            </Button>
          }
        >
          <strong>Someone else changed these settings meanwhile.</strong> Nothing was saved. Loading the latest replaces what you typed here.
        </Callout>
      ) : (
        failed !== undefined && <FailureCallout error={failed} />
      )}
      {testing && (
        <Callout tone="info" icon={MailCheck}>
          <span role="status">
            <strong>A test email is on its way.</strong> These values are not in use yet. This page shows the answer of the mail service as soon as it is there.
          </span>
        </Callout>
      )}
      {test?.state === "FAILED" && (
        <Callout tone="danger">
          <strong>The test {relative(test.askedAt)} failed, so the values before stay in use.</strong> {test.message} It was tried with{" "}
          {[test.values.senderName, test.values.senderAddress ?? "the sender address of the server"].filter(Boolean).join(", ")}.
        </Callout>
      )}
      <form method="post" noValidate ref={form} tabIndex={-1} onSubmit={onSubmit}>
        <Panel
          title={title}
          description={description}
          actions={
            isSensitive(section) && (
              <Badge tone="warning" icon={ShieldAlert}>
                Security-sensitive
              </Badge>
            )
          }
          footer={
            <>
              <span className="lead" role="status">
                {testing ? "Waiting for the test email" : dirty ? "Unsaved changes" : now.updatedAt ? `Saved ${relative(now.updatedAt)}${now.updatedBy ? ` by ${now.updatedBy}` : ""}` : "No unsaved changes"}
              </span>
              {allowed && (
                <>
                  <Button
                    disabled={!dirty || testing || pending !== undefined}
                    onClick={() => {
                      resume(null);
                      take(base);
                    }}
                  >
                    Discard
                  </Button>
                  <Button type="submit" variant="primary" disabled={(!dirty || testing) && pending === undefined} pending={pending === "save"} pendingLabel="Saving…">
                    {saveLabel}
                  </Button>
                </>
              )}
            </>
          }
        >
          <fieldset className="stack" disabled={!allowed || testing || pending !== undefined} aria-label={title}>
            <SectionFields
              section={section}
              settings={settings}
              fields={testing ? fieldsOf(test.values) : fields}
              errors={errors}
              set={(name, value) => {
                setFields((before) => ({ ...before, [name]: value }));
                setErrors(({ [name]: _, ...others }) => others);
              }}
            />
          </fieldset>
        </Panel>
      </form>
      {asked && (
        <ConfirmDialog
          open
          onOpenChange={() => setAsked(undefined)}
          title={section === "email" ? "Test the new email configuration?" : `Save ${title.toLowerCase()}?`}
          confirmLabel={section === "email" ? "Send test email" : "Save changes"}
          impact={effects(section, base.values, asked)}
          reason
          focusAfter={place}
          onConfirm={async ({ reason = "" }) => {
            try {
              await send(asked, reason);
            } catch (error) {
              const refused = refusedFields(error);
              if (!refused && !isConflict(error)) throw error;
              // What is wrong stands on the page behind, so the dialog closes.
              setErrors(refused ?? {});
              setFailed(error);
            }
          }}
        />
      )}
      {guard}
    </>
  );
}
