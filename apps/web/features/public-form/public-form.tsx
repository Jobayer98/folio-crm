"use client";
import { checkAnswers, formUtmKeys } from "@folio/contracts/capture-forms";
import { CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { FormFailure, publicFormApi, type PublicForm, type SubmittedForm } from "./api";
import { type Answer, type Answers, FormFields, consentKey, firstInvalid } from "./form-fields";

/** The server takes nothing sent sooner after the page was made; a quick, autofilled visitor waits the rest here. */
const EARLIEST_MS = 3_100;
/** The server's limit is 24 hours; a page open nearly that long asks for a new token first. */
const LATEST_MS = 23 * 60 * 60 * 1000;

const idPrefix = "form";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function failureText(error: unknown) {
  if (!(error instanceof FormFailure)) return "Check your connection and try again. Your answers are still here.";
  if (error.status === 404) return "This form is no longer available.";
  if (error.status === 429) return "Too many tries from your network. Wait a minute, then send again.";
  if (error.status === 413) return "Your answers are too long. Shorten them and send again.";
  return "Your answers could not be sent. Try again in a moment.";
}

/** Campaign values from the page's own address, for the form's owner to see which advert brought the visitor. */
function campaign() {
  const query = new URLSearchParams(window.location.search);
  return Object.fromEntries(
    Object.entries(formUtmKeys).flatMap(([parameter, key]) => {
      const value = query.get(parameter)?.trim();
      return value ? [[key, value.slice(0, 500)]] : [];
    }),
  );
}

/** The hosted form: asks, checks with the server's own rules, sends once, and then says so or sends the visitor on. */
export function PublicFormView({ publicId, form }: { publicId: string; form: PublicForm }) {
  const [answers, setAnswers] = useState<Answers>({});
  const [region, setRegion] = useState(form.phoneRegion ?? "");
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<SubmittedForm | null>(null);
  const token = useRef({ value: form.token, at: 0 });
  const busy = useRef(false);
  const trap = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    token.current.at = Date.now();
    // A page brought back by the Back button still holds its used token, which would make no second lead.
    const onShow = (event: PageTransitionEvent) => event.persisted && window.location.reload();
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  useEffect(() => {
    if (!sent) return;
    done.current?.focus();
    if (!sent.redirectUrl) return;
    try {
      // The whole tab, also from inside another site's frame; the link below is there when a browser refuses.
      (window.top ?? window).location.href = sent.redirectUrl;
    } catch {
      // Refused: the visitor sees the message and the link.
    }
  }, [sent]);

  const clear = (key: string) =>
    setErrors((previous) => {
      if (Object.keys(previous).length === 0) return previous;
      const { [key]: _own, ...rest } = previous;
      if (key === "email" || key === "phone") delete rest.emailOrPhone;
      return rest;
    });
  const show = (next: Record<string, string>) => {
    setErrors(next);
    // After the messages are in the page, so that a screen reader reads the field with its error.
    requestAnimationFrame(() => firstInvalid(idPrefix, form, next)?.focus());
  };

  const send = async () => {
    if (busy.current) return;
    setFailure(null);
    const { errors: found, values } = checkAnswers(form.questions, answers, region || null);
    if (form.consent?.required && !consent) found[consentKey] = "Tick the box to agree.";
    if (Object.keys(found).length > 0) return show(found);
    setErrors({});
    busy.current = true;
    setSending(true);
    try {
      if (Date.now() - token.current.at > LATEST_MS) {
        const latest = await publicFormApi.read(publicId);
        if (latest.formVersion !== form.formVersion) return setChanged(true);
        token.current = { value: latest.token, at: Date.now() };
      }
      const wait = EARLIEST_MS - (Date.now() - token.current.at);
      if (wait > 0) await pause(wait);
      setSent(await publicFormApi.submit(publicId, { token: token.current.value, answers: values, consent, utm: campaign(), website: trap.current?.value ?? "" }));
    } catch (error) {
      const next: Record<string, string> = {};
      if (error instanceof FormFailure)
        for (const [path, message] of Object.entries(error.details)) {
          if (path.startsWith("answers.")) next[path.slice("answers.".length)] = message;
          else if (path === consentKey) next[consentKey] = message;
        }
      if (Object.keys(next).length > 0) show(next);
      else setFailure(failureText(error));
    } finally {
      busy.current = false;
      setSending(false);
    }
  };

  if (sent) {
    return (
      <div className="grid justify-items-start gap-3">
        <CircleCheck className="size-8 text-success" aria-hidden="true" />
        <h1 ref={done} tabIndex={-1} className="m-0 text-xl font-semibold text-ink outline-none">
          Sent
        </h1>
        <p className="m-0 whitespace-pre-line text-ink-muted [overflow-wrap:anywhere]">{sent.message}</p>
        {sent.redirectUrl && (
          <a href={sent.redirectUrl} target="_top" className="text-sm font-medium">
            Continue
          </a>
        )}
      </div>
    );
  }
  return (
    <>
      <header className="mb-6 grid gap-1 [overflow-wrap:anywhere]">
        <p className="m-0 text-sm text-ink-muted">{form.workspaceName}</p>
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-ink">{form.title}</h1>
      </header>
      <form
        noValidate
        className="grid gap-6"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <FormFields
          idPrefix={idPrefix}
          form={form}
          answers={answers}
          onAnswer={(key: string, value: Answer) => {
            setAnswers((previous) => ({ ...previous, [key]: value }));
            clear(key);
          }}
          region={region}
          onRegionChange={(next) => {
            setRegion(next);
            clear("phone");
          }}
          consent={consent}
          onConsentChange={(given) => {
            setConsent(given);
            clear(consentKey);
          }}
          errors={errors}
          disabled={sending}
        />
        {/* A trap for scripts that fill every field. People never see, reach or hear it. */}
        <div aria-hidden="true" className="absolute -left-[999rem] h-px w-px overflow-hidden">
          <label htmlFor="form-website">Leave this empty</label>
          <input ref={trap} id="form-website" name="website" type="text" tabIndex={-1} autoComplete="off" />
        </div>
        {failure && <ErrorState message={failure} />}
        {changed && (
          <ErrorState message="This form changed since you opened it. Load it again; your answers will need to be typed again." onRetry={() => window.location.reload()} />
        )}
        <Button type="submit" variant="primary" className="h-(--control-height) w-full text-base" pending={sending} pendingLabel="Sending…">
          Send
        </Button>
      </form>
    </>
  );
}
