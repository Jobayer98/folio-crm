"use client";
import { TextField } from "../../components/fields";
import { Dialog, Drawer, useToast } from "../../components/overlays";
import { Button, Callout, FailureCallout } from "../../components/ui";
import { type Schema, api } from "../../lib/api";
import { dateTime } from "../../lib/format";
import { required, useForm } from "../../lib/form";
import { type EmailDetail, pathOf, versionName } from "./data";
import { PreviewPanel, usePreview } from "./preview";

export function PublishDialog({ email, close, onDone }: { email: EmailDetail; close: () => void; onDone: (answer: Schema["OperatorEmailResponse"]) => void }) {
  const toast = useToast();
  const next = (email.versions[0]?.number ?? 0) + 1;
  const form = useForm(
    (values) => required(values, { note: "Say what changed." }),
    async ({ note = "" }) => {
      const answer = await api<Schema["OperatorEmailResponse"]>("POST", `${pathOf(email.key)}/publish`, { body: { version: email.version, note: note.trim() } });
      toast(`Version ${next} published`, { detail: "The next email of this kind uses it." });
      close();
      onDone(answer);
    },
  );
  return (
    <Dialog open onOpenChange={close} title={`Publish version ${next} of ${email.name}?`}>
      <form method="post" noValidate onSubmit={form.onSubmit}>
        <div className="modal-body">
          {form.failed !== undefined && <FailureCallout error={form.failed} />}
          <Callout tone="warning">
            <strong>What happens</strong>
            <ul>
              <li>Every email of this kind uses the new text from now on, for all businesses.</li>
              <li>{versionName(next - 1)} stays in the history and can be restored.</li>
            </ul>
          </Callout>
          <TextField label="What changed" name="note" required maxLength={120} autoComplete="off" hint="Shown in the version history." error={form.errors.note} />
        </div>
        <footer className="modal-foot">
          <Button onClick={close}>Cancel</Button>
          <Button type="submit" variant="primary" pending={form.pending} pendingLabel="Publishing…">
            Publish
          </Button>
        </footer>
      </form>
    </Dialog>
  );
}

/** An earlier text, or the standard one, as it was sent. */
export function VersionDrawer({ email, number, close, onRestore }: { email: EmailDetail; number: number; close: () => void; onRestore?: (() => void) | undefined }) {
  const version = email.versions.find((each) => each.number === number);
  const { query } = usePreview(email.key, version ?? email.standard);
  return (
    <Drawer open onOpenChange={close} title={versionName(number)} description={version ? `${dateTime(version.publishedAt)}${version.publishedBy ? ` · ${version.publishedBy}` : ""} · ${version.note}` : "The text Folio comes with."}>
      <div className="stack">
        <PreviewPanel query={query} />
        {onRestore && (
          <Button
            onClick={() => {
              close();
              onRestore();
            }}
          >
            Restore as draft
          </Button>
        )}
      </div>
    </Drawer>
  );
}
