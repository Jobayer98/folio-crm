"use client";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { tenancyApi } from "./api";

/** The topics a signal can name (Platform §20). */
export type SignalTopic = "notifications" | "conversation" | "import" | "export";
/** `ids` empty with `resync` true: anything on this topic may have changed, refetch it all. */
export type SignalHandler = (ids: readonly string[], resync: boolean) => void;

type Listeners = Map<SignalTopic, Set<SignalHandler>>;
const SignalContext = createContext<Listeners | null>(null);

/** After the server refuses a stream (signed out, left, busy), the next try waits this long, doubling to a minute. */
const FIRST_RETRY_MS = 5000;
const LAST_RETRY_MS = 60_000;

/**
 * One live stream per workspace page (BR-PLT-016 allows three per member, so a few tabs fit). Signals are hints: a
 * handler refetches through the normal API, and every consumer keeps its own polling, so a closed or refused stream
 * only makes updates slower (BR-PLT-015). A network drop is retried by the browser with `Last-Event-ID`; a refusal is
 * retried here after a request through the normal transport, which restores an expired session first.
 */
export function SignalsProvider({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const [listeners] = useState<Listeners>(() => new Map());
  const current = useRef(listeners);

  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    let source: EventSource | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = FIRST_RETRY_MS;
    let stopped = false;
    const notify = (topic: SignalTopic, ids: readonly string[], resync: boolean) => {
      for (const handler of current.current.get(topic) ?? []) handler(ids, resync);
    };
    const connect = () => {
      if (stopped) return;
      source = new EventSource(`/api/v1/workspaces/${workspaceId}/signals`);
      source.addEventListener("open", () => {
        delay = FIRST_RETRY_MS;
      });
      source.addEventListener("signal", (event) => {
        try {
          const data = JSON.parse((event as MessageEvent<string>).data) as { topic: SignalTopic; ids: string[] };
          notify(data.topic, data.ids, false);
        } catch {
          // A malformed frame is ignored; polling covers it.
        }
      });
      source.addEventListener("resync", () => {
        for (const topic of current.current.keys()) notify(topic, [], true);
      });
      source.addEventListener("error", () => {
        // CONNECTING: the browser reconnects by itself. CLOSED: the server refused; try again later.
        if (!source || source.readyState !== EventSource.CLOSED) return;
        source.close();
        source = null;
        retry = setTimeout(() => {
          const signal = new AbortController().signal;
          tenancyApi.getMyMembership(workspaceId, signal).then(
            () => connect(),
            () => {
              if (!stopped) retry = setTimeout(connect, delay);
            },
          );
        }, delay);
        delay = Math.min(delay * 2, LAST_RETRY_MS);
      });
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      source?.close();
    };
  }, [workspaceId]);

  return <SignalContext.Provider value={listeners}>{children}</SignalContext.Provider>;
}

/** Calls `handler` for each signal on `topic` while the component is mounted; outside a workspace it does nothing. */
export function useSignal(topic: SignalTopic, handler: SignalHandler) {
  const listeners = useContext(SignalContext);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => {
    if (!listeners) return;
    const forward: SignalHandler = (ids, resync) => latest.current(ids, resync);
    const set = listeners.get(topic) ?? new Set();
    set.add(forward);
    listeners.set(topic, set);
    return () => {
      set.delete(forward);
    };
  }, [listeners, topic]);
}
