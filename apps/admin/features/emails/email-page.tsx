"use client";
import { operatorEmailLimits as limits } from "@folio/contracts/operator-console";
import { CircleAlert, Pencil, Rocket, Send } from "lucide-react";
import { useParams } from "next/navigation";
import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { TextArea, TextField } from "../../components/fields";
import { useLeaveGuard } from "../../components/leave-guard";
import { ConfirmDialog, useToast } from "../../components/overlays";
import { Badge, Button, Callout, ErrorState, FailureCallout, NotFoundState, PageHeader, Panel, RefreshFailure } from "../../components/ui";
import { ApiFailure, type Schema, api, isMissing } from "../../lib/api";
import { dateTime, relative } from "../../lib/format";
import { Page, PageSkeleton, useSession } from "../shell/public";
import { EmailBadge, type EmailDetail, type EmailText, categoryNames, pathOf, useEmail, useKeep, versionName } from "./data";
import { PublishDialog, VersionDrawer } from "./dialogs";
import { PreviewPanel, usePreview } from "./preview";

/** One system email: its text, how it looks, and the texts before it (BR-OPS-033). */
export function EmailPage() {
  const { emailKey } = useParams<{ emailKey: string }>();
  const { can } = useSession();
  const query = useEmail(emailKey, can("content.view"));
  const [round, setRound] = useState(0);
  const email = query.data;
  return (
    <Page title={email?.name ?? "System email"} permission="content.view" parent={{ label: "System Email Templates", href: "/emails" }}>
      {email ? (
        <>
          {query.isError && <RefreshFailure what="This email" error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
          <Editor
            key={`${email.key} ${round}`}
            first={email}
            onReload={async () => {
              const { isSuccess } = await query.refetch();
              if (isSuccess) setRound((count) => count + 1);
            }}
          />
        </>
      ) : query.isError ? (
        <div className="panel">
          {isMissing(query.error) ? <NotFoundState what="Email" back="/emails" backLabel="Back to emails" /> : <ErrorState error={query.error} onRetry={() => query.refetch()} retrying={query.isFetching} />}
        </div>
      ) : (
        <PageSkeleton />
      )}
    </Page>
  );
}

const textOf = ({ draft, sent }: EmailDetail): EmailText => ({ subject: (draft ?? sent).subject, body: (draft ?? sent).body });
const same = (a: EmailText, b: EmailText) => a.subject.trim() === b.subject.trim() && a.body.trim() === b.body.trim();
type Problems = Readonly<Record<string, string>>;

/** It starts from the email as first read, so that a later change by someone else is a conflict and not overwritten. */
function Editor({ first, onReload }: { first: EmailDetail; onReload: () => Promise<void> }) {
  const { can } = useSession();
  const manage = can("content.manage");
  const toast = useToast();
  const keep = useKeep();
  const form = useRef<HTMLFormElement>(null);
  const lastField = useRef<keyof EmailText>("body");
  const [email, setEmail] = useState(first);
  const [text, setText] = useState(() => textOf(first));
  const [errors, setErrors] = useState<Problems>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState<"save" | "test" | "publish" | "restore" | "reload">();
  const [open, setOpen] = useState<"publish" | "discard">();
  const [viewed, setViewed] = useState<number>();
  const [replacing, setReplacing] = useState<number>();
  const dirty = !same(text, textOf(email));
  const guard = useLeaveGuard(dirty);
  const { query: preview, current } = usePreview(email.key, text);
  const live = Object.fromEntries((current?.issues ?? []).map(({ field, message }) => [field, message]));
  const { draft, sent, issues, versions } = email;
  const latest = versions[0];
  const conflict = failed instanceof ApiFailure && failed.code === "VERSION_CONFLICT";

  /** Takes over what the server says now, also into the fields. */
  function take(answer: Schema["OperatorEmailResponse"]) {
    keep(answer);
    setEmail(answer.data);
    setText(textOf(answer.data));
    setErrors({});
    setFailed(undefined);
  }
  function set(change: Partial<EmailText>) {
    setText((before) => ({ ...before, ...change }));
    setErrors({});
  }
  function point(wrong: Problems) {
    flushSync(() => setErrors(wrong));
    form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }
  function fail(error: unknown) {
    setFailed(error);
    if (error instanceof ApiFailure && Object.keys(error.details).length > 0) point(error.details);
  }

  async function save(): Promise<EmailDetail | undefined> {
    setFailed(undefined);
    const empty = { ...(!text.subject.trim() && { subject: "Enter a subject." }), ...(!text.body.trim() && { body: "Enter the text." }) };
    if (Object.keys(empty).length > 0) {
      point(empty);
      return undefined;
    }
    try {
      const answer = await api<Schema["OperatorEmailResponse"]>("PUT", `${pathOf(email.key)}/draft`, { body: { version: email.version, subject: text.subject, body: text.body } });
      take(answer);
      return answer.data;
    } catch (error) {
      fail(error);
      return undefined;
    }
  }
  /** What is typed is saved first, so that a test and a new version say what is on the screen. */
  async function saved(step: "save" | "test" | "publish", then: (email: EmailDetail) => Promise<void> | void) {
    if (pending) return;
    setPending(step);
    const now = dirty || step === "save" ? await save() : email;
    try {
      if (now) await then(now);
    } catch (error) {
      fail(error);
    } finally {
      setPending(undefined);
    }
  }
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void saved("save", () => toast("Draft saved", { detail: "Customers still get the text in use." }));
  };
  const test = () =>
    saved("test", async ({ key, version }) => {
      const { data } = await api<Schema["OperatorEmailTestResponse"]>("POST", `${pathOf(key)}/test`, { body: { version } });
      toast("Test email on its way", { detail: `To ${data.to}, with sample values.` });
    });
  const publish = () =>
    saved("publish", (now) => {
      const wrong = Object.fromEntries((now.draft?.issues ?? []).map(({ field, message }) => [field, message]));
      if (Object.keys(wrong).length > 0) point(wrong);
      else setOpen("publish");
    });
  async function restore(number: number) {
    if (pending) return;
    setPending("restore");
    try {
      take(await api<Schema["OperatorEmailResponse"]>("POST", `${pathOf(email.key)}/restore`, { body: { version: email.version, number } }));
      toast(`${versionName(number)} restored as a draft`, { detail: "Publish it to start sending it." });
    } catch (error) {
      setFailed(error);
    } finally {
      setPending(undefined);
    }
  }
  function insert(name: string) {
    const field = name === "action.url" ? "body" : lastField.current;
    const control = form.current?.elements.namedItem(field) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!control) return;
    const [start, end] = [control.selectionStart ?? control.value.length, control.selectionEnd ?? control.value.length];
    const written = name === "action.url" ? "[Link text]({{action.url}})" : `{{${name}}}`;
    flushSync(() => set({ [field]: control.value.slice(0, start) + written + control.value.slice(end) }));
    control.focus();
    control.setSelectionRange(start + written.length, start + written.length);
  }

  const unchanged = !dirty && (!draft || same(draft, latest ?? email.standard));
  const field = (name: keyof EmailText) => ({
    name, value: text[name], required: true, readOnly: !manage || pending !== undefined, error: errors[name] ?? live[name],
    onFocus: () => {
      lastField.current = name;
    },
    onChange: ({ target }: { target: { value: string } }) => set({ [name]: target.value }),
  });
  return (
    <>
      <PageHeader
        title={email.name}
        badges={<EmailBadge usable={issues.length === 0} hasDraft={draft !== null} />}
        description={email.description}
        meta={
          <>
            <span>{categoryNames[email.category]}</span>
            <span>In use: {versionName(sent.number)}</span>
            {latest && sent.number === latest.number && <span>Published {relative(latest.publishedAt)}{latest.publishedBy ? ` by ${latest.publishedBy}` : ""}</span>}
          </>
        }
        actions={
          manage && (
            <Button icon={Send} onClick={test} pending={pending === "test"} pendingLabel="Sending…">
              Send test to me
            </Button>
          )
        }
      />
      {issues.length > 0 && latest && (
        <Callout tone="danger" icon={CircleAlert}>
          <strong>Version {latest.number} cannot be sent, so customers get the standard text.</strong> {issues.map(({ message }) => message).join(" ")} Correct it and publish a new version.
        </Callout>
      )}
      {conflict ? (
        <Callout
          tone="danger"
          action={
            <Button
              small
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
          <strong>Someone else changed this email meanwhile.</strong> Nothing was saved. Loading the latest replaces what you typed here.
        </Callout>
      ) : (
        failed !== undefined && <FailureCallout error={failed} />
      )}
      {draft && (
        <Callout tone="warning" icon={Pencil}>
          <strong>This is a draft</strong>, saved {relative(draft.savedAt)}
          {draft.savedBy ? ` by ${draft.savedBy}` : ""}. Customers still get {sent.number === 0 ? "the standard text" : `version ${sent.number}`}.
        </Callout>
      )}
      <div className="grid cols-2 email-grid align-start">
        <div className="stack">
          <Panel title="Text">
            <form method="post" noValidate ref={form} id="email-form" onSubmit={onSubmit} className="stack">
              <TextField label="Subject" maxLength={limits.subject} autoComplete="off" {...field("subject")} />
              <TextArea label="Text" rows={14} maxLength={limits.body} hint="An empty line starts a new paragraph. A link is [text]({{action.url}}) in a paragraph of its own. HTML is shown as text." {...field("body")} />
              <fieldset className="stack-sm">
                <legend className="medium small">Variables</legend>
                <ul className="variables">
                  {email.variables.map(({ name, about, required }) => (
                    <li key={name} className="variable">
                      {manage ? (
                        <button type="button" className="chip chip-btn" aria-label={`Insert ${name}`} onClick={() => insert(name)}>
                          {`{{${name}}}`}
                        </button>
                      ) : (
                        <span className="chip mono">{`{{${name}}}`}</span>
                      )}
                      <span className="small muted">
                        {about}
                        {required && " Required."}
                      </span>
                    </li>
                  ))}
                </ul>
                {email.variables.length === 0 && <p className="small muted">This email has no variables.</p>}
              </fieldset>
            </form>
          </Panel>
        </div>
        <div className="stack">
          <PreviewPanel query={preview} />
          <Panel title="Versions" flush>
            <ul className="list">
              {versions.map(({ number, note, publishedAt, publishedBy }) => (
                <VersionLine key={number} number={number} current={sent.number === number} note={note} detail={`${dateTime(publishedAt)}${publishedBy ? ` · ${publishedBy}` : ""}`} onView={() => setViewed(number)} />
              ))}
              <VersionLine number={0} current={sent.number === 0} note="The text Folio comes with" onView={() => setViewed(0)} />
            </ul>
          </Panel>
        </div>
      </div>
      {manage && (
        <div className="save-bar">
          <span className="small muted grow" role="status">
            {dirty ? "Unsaved changes" : draft ? "Draft saved" : "Nothing changed yet"}
          </span>
          {draft && (
            <Button variant="ghost" onClick={() => setOpen("discard")}>
              Discard draft
            </Button>
          )}
          <Button type="submit" form="email-form" disabled={!dirty && pending === undefined} pending={pending === "save"} pendingLabel="Saving…">
            Save draft
          </Button>
          <Button variant="primary" icon={Rocket} onClick={publish} disabled={unchanged && pending === undefined} pending={pending === "publish"} pendingLabel="Saving…">
            Publish
          </Button>
        </div>
      )}
      {open === "publish" && <PublishDialog email={email} close={() => setOpen(undefined)} onDone={take} />}
      {open === "discard" && (
        <ConfirmDialog
          open
          onOpenChange={() => setOpen(undefined)}
          title="Discard this draft?"
          confirmLabel="Discard draft"
          danger
          impact={["What the draft says is lost.", `Customers go on getting ${sent.number === 0 ? "the standard text" : `version ${sent.number}`}.`]}
          onConfirm={async () => take(await api<Schema["OperatorEmailResponse"]>("POST", `${pathOf(email.key)}/discard-draft`, { body: { version: email.version } }))}
        />
      )}
      {viewed !== undefined && <VersionDrawer email={email} number={viewed} close={() => setViewed(undefined)} onRestore={manage ? () => (draft || dirty ? setReplacing(viewed) : void restore(viewed)) : undefined} />}
      {replacing !== undefined && (
        <ConfirmDialog
          open
          onOpenChange={() => setReplacing(undefined)}
          title="Replace the draft?"
          confirmLabel="Replace"
          danger
          impact={[`${versionName(replacing)} takes the place of what the draft says now.`, "Nothing is published by it."]}
          onConfirm={() => restore(replacing)}
        />
      )}
      {guard}
    </>
  );
}

const VersionLine = ({ number, current, note, detail, onView }: { number: number; current: boolean; note: string; detail?: string; onView: () => void }) => (
  <li>
    <span className="grow">
      <span className="medium">{versionName(number)}</span> {current && <Badge tone="success">In use</Badge>}
      <span className="xsmall muted block">{[note, detail].filter(Boolean).join(" · ")}</span>
    </span>
    <Button small onClick={onView} aria-label={`View ${versionName(number).toLowerCase()}`}>
      View
    </Button>
  </li>
);
