"use client";
import { replyToSupportRequestInput } from "@folio/contracts/support";
import { Check, ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Toast } from "../../components/shared/toast";
import { Avatar } from "../../components/ui/avatar";
import { Button } from "../../components/ui/button";
import { focusLost, useKeepFocus } from "../../lib/focus";
import { formatInZone } from "../engagement/public";
import { ApiFailure, failureMessage, failureReference, failureScope, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { SupportRequest } from "./api";
import { StateBadge, sentFailure } from "./labels";
import { MessageField } from "./message-field";
import { useAnswerRequest, useSolveRequest, useSupportRequest } from "./queries";
import { RequestSkeleton } from "./skeletons";
import { AccessBanner } from "./support-access";

const isId = (value: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

/** One question to Folio's support at `/w/{workspaceId}/support/{requestId}`: its messages, and the next one. */
export function RequestPage() {
  const workspaceId = useWorkspaceId();
  const { requestId } = useParams<{ requestId: string }>();
  const query = useSupportRequest(workspaceId, requestId, isId(requestId));
  const settings = useWorkspaceSettings(workspaceId);
  const zone = settings.data?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const back = (
    <Link href={`/w/${workspaceId}/support`} className="inline-flex items-center gap-1 text-sm font-medium no-underline">
      <ChevronLeft className="size-4" aria-hidden="true" />
      Support
    </Link>
  );
  const failure = failureScope(query);
  if (!isId(requestId) || failure === "load") {
    const missing = !isId(requestId) || (query.error instanceof ApiFailure && query.error.status === 404);
    return (
      <div className="grid max-w-record gap-6">
        <div>{back}</div>
        {missing ? (
          <div className="grid gap-1">
            <h1 className="m-0 text-xl font-semibold tracking-tight text-ink">This request is not available</h1>
            <p className="m-0 text-sm text-ink-muted">It may not exist, or it is a colleague’s. Members see only their own requests.</p>
          </div>
        ) : (
          <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }
  if (!query.data) {
    return (
      <div className="max-w-record" aria-busy="true">
        <LoadingStatus label="Loading request" />
        <RequestSkeleton />
      </div>
    );
  }
  const request = query.data;
  return (
    <div className="grid max-w-record min-w-0 gap-6">
      <div>{back}</div>
      <PageHeader title={request.subject} description={`${request.number} · asked by ${request.requesterName} on ${formatInZone(request.createdAt, zone)}`} actions={<StateBadge state={request.state} />} />
      {failure === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      <Messages messages={request.messages} zone={zone} />
      <AccessBanner requestId={request.id} />
      <Answer key={request.id} request={request} />
    </div>
  );
}

const Messages = ({ messages, zone }: Pick<SupportRequest, "messages"> & { zone: string }) => (
  <ol aria-label="Messages" className="m-0 list-none overflow-hidden rounded-surface border border-border-subtle bg-surface p-0">
    {messages.map(({ id, from, authorName, text, createdAt }) => (
      <li key={id} className={`grid grid-cols-[2rem_minmax(0,1fr)] gap-3 border-t border-border-subtle px-4 py-4 first:border-t-0 ${from === "SUPPORT" ? "bg-action-tint/40" : ""}`}>
        <Avatar name={authorName} />
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium [overflow-wrap:anywhere]">{from === "SUPPORT" ? `${authorName}, Folio support` : from === "YOU" ? `${authorName} (you)` : authorName}</span>
            <time dateTime={createdAt} className="text-xs text-ink-muted tabular-nums">
              {formatInZone(createdAt, zone)}
            </time>
          </div>
          <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
        </div>
      </li>
    ))}
  </ol>
);

function Answer({ request: { id, state, messages } }: { request: SupportRequest }) {
  const workspaceId = useWorkspaceId();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const [again, setAgain] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dismiss = useCallback(() => setToast(null), []);
  const answer = useAnswerRequest(workspaceId, id);
  const solve = useSolveRequest(workspaceId, id);
  const solved = useRef<HTMLParagraphElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const busy = answer.isPending || solve.isPending;
  useKeepFocus(busy);
  const field = () => form.current?.querySelector("textarea")?.focus();
  const unsent = text.trim() !== "";
  useEffect(() => {
    if (!unsent) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsent]);
  // The button that was pressed is gone: the focus goes to what took its place.
  const solving = useRef(false);
  useLayoutEffect(() => {
    if (state !== "SOLVED" || !solving.current) return;
    solving.current = false;
    if (focusLost()) (solved.current ?? form.current?.querySelector("textarea"))?.focus();
  }, [state]);
  useEffect(() => {
    if (again) form.current?.querySelector("textarea")?.focus();
  }, [again]);
  const label = messages.some(({ from }) => from === "SUPPORT") ? "Your answer" : "Add a message";
  const send = () => {
    if (busy) return;
    const parsed = replyToSupportRequestInput.safeParse({ message: text });
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message);
      field();
      return;
    }
    setProblem(undefined);
    solve.reset();
    answer.mutate(parsed.data.message, {
      onSuccess: () => {
        setText("");
        setAgain(false);
        setToast("Sent");
      },
    });
  };
  const failure = answer.error ?? solve.error;
  // What was typed stays in reach, also when the request is solved somewhere else meanwhile.
  if (state === "SOLVED" && !again && !unsent) {
    return (
      <>
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-muted">
          <p ref={solved} tabIndex={-1} className="m-0 outline-none">
            This request is solved. If something is still wrong, write again.
          </p>
          <Button size="sm" onClick={() => setAgain(true)}>
            Write again
          </Button>
        </div>
        <Toast message={toast} onDismiss={dismiss} />
      </>
    );
  }
  return (
    <>
      <form
        ref={form}
        noValidate
        aria-label="Answer"
        className="grid min-w-0 gap-4 rounded-surface border border-border-subtle bg-surface p-4"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        {failure && <ErrorState message={sentFailure(failure)} requestId={failureReference(failure)} />}
        <MessageField id="support-answer" label={label} value={text} onChange={setText} rows={4} error={problem} disabled={answer.isPending} {...(state === "SOLVED" && { hint: "Sending opens the request again." })} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="primary" size="sm" pending={answer.isPending} pendingLabel="Sending…" disabled={solve.isPending}>
            Send
          </Button>
          {state !== "SOLVED" && (
            <Button
              variant="ghost"
              size="sm"
              pending={solve.isPending}
              pendingLabel="Saving…"
              disabled={answer.isPending}
              onClick={() => {
                answer.reset();
                solving.current = true;
                solve.mutate(undefined, {
                  onSuccess: () => setToast("Marked as solved"),
                });
              }}
            >
              <Check aria-hidden="true" />
              It’s solved
            </Button>
          )}
        </div>
      </form>
      <Toast message={toast} onDismiss={dismiss} />
    </>
  );
}
