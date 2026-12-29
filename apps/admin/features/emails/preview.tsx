"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Callout, Loading, Panel, Skeleton } from "../../components/ui";
import { type Schema, api, failureText } from "../../lib/api";
import { type EmailText, pathOf } from "./data";

type Shown = Schema["OperatorEmailPreviewResult"];

/** How the server would send this text, asked once the typing has paused. */
export function usePreview(key: string, { subject, body }: EmailText) {
  const text = JSON.stringify({ subject, body });
  const [asked, setAsked] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), 700);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useQuery({
    queryKey: ["email-preview", key, asked],
    queryFn: ({ signal }) => api<Schema["OperatorEmailPreviewResponse"]>("POST", `${pathOf(key)}/preview`, { body: JSON.parse(asked), signal }),
    select: ({ data }) => data,
    placeholderData: keepPreviousData,
    staleTime: Number.POSITIVE_INFINITY,
  });
  return { query, current: asked === text && !query.isPlaceholderData ? query.data : undefined };
}

/** The email as text, never as markup: what looks like a tag is shown as it is written. */
export const Mail = ({ shown, narrow }: { shown: Shown; narrow?: boolean }) => (
  <article className="mail" data-mode={narrow ? "phone" : "desktop"} aria-label="Email preview">
    <header className="mail-meta">
      <span className="muted">Subject</span> <strong>{shown.subject || "—"}</strong>
    </header>
    <div className="mail-body">
      {shown.blocks.map(({ text, link }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: paragraphs have no name, and two can be alike.
        <p key={index}>{link ? <span className="mail-link">{text}</span> : text}</p>
      ))}
    </div>
  </article>
);

export function PreviewPanel({ query }: { query: ReturnType<typeof usePreview>["query"] }) {
  const [narrow, setNarrow] = useState(false);
  return (
    <Panel
      title="Preview"
      description="With sample values"
      actions={
        <fieldset className="segmented">
          <legend className="sr-only">Width of the preview</legend>
          {[false, true].map((phone) => (
            <button key={String(phone)} type="button" aria-pressed={narrow === phone} onClick={() => setNarrow(phone)}>
              {phone ? "Phone" : "Desktop"}
            </button>
          ))}
        </fieldset>
      }
    >
      <div className="stack">
        {query.isError && (
          <Callout
            tone="danger"
            action={
              <Button small onClick={() => query.refetch()} pending={query.isFetching}>
                Try again
              </Button>
            }
          >
            The preview is not up to date. {failureText(query.error)}
          </Callout>
        )}
        {query.data ? (
          <Mail shown={query.data} narrow={narrow} />
        ) : (
          !query.isError && (
            <Loading label="Loading the preview">
              <Skeleton width="60%" height={16} />
              <Skeleton height={120} />
            </Loading>
          )
        )}
      </div>
    </Panel>
  );
}
