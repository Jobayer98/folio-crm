"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { checkResponse, loadSession, submitAuth } from "../auth/public";
import { ApiFailure, type Identity } from "./api";

interface SessionValue {
  identity: Identity;
  signOut: () => Promise<void>;
}
const SessionContext = createContext<SessionValue | null>(null);

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SignedIn.");
  return value;
}

function makeClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // API failures are answers (404, 403); only network failures are worth one silent retry.
        retry: (count, error) => !(error instanceof ApiFailure) && count < 1,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
}

/**
 * Gate for every signed-in page. Renders at once when this tab already knows the identity (just signed in) and checks
 * again behind the page; otherwise shows the page's own `fallback` until the check answers. Sends signed-out users to
 * sign in, and clears all cached data when the identity changes in this or another tab.
 */
export function SignedIn({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const router = useRouter();
  const [client] = useState(makeClient);
  const [identity, setIdentity] = useState<Identity | null | undefined>();
  const [failed, setFailed] = useState(false);
  const task = useRef<AbortController | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const restore = useCallback(async () => {
    task.current?.abort();
    const controller = new AbortController();
    task.current = controller;
    setFailed(false);
    try {
      const user = await loadSession({ kind: "restore" }, controller.signal);
      if (controller.signal.aborted) return;
      setIdentity((previous) => {
        if (previous && previous.id !== user?.id) client.clear();
        return user;
      });
      if (!user) router.replace("/login");
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [client, router]);

  useEffect(() => {
    const updates = new BroadcastChannel("folio-session");
    channel.current = updates;
    updates.onmessage = () => {
      client.cancelQueries();
      client.clear();
      void restore();
    };
    void restore();
    return () => {
      task.current?.abort();
      updates.close();
      channel.current = null;
      client.clear();
    };
  }, [client, restore]);

  const signOut = useCallback(async () => {
    const response = await submitAuth("logout", {}, new AbortController().signal);
    // 401 means the session had already ended, which is the outcome the user asked for.
    if (response.status !== 401) await checkResponse(response);
    await client.cancelQueries();
    client.clear();
    channel.current?.postMessage("identity-changed");
    router.replace("/login");
  }, [client, router]);

  if (failed) {
    return (
      <main className="grid min-h-svh place-items-center bg-surface-subtle p-6 text-center">
        <div className="grid max-w-sm gap-4">
          <p role="alert" className="m-0 text-ink">
            We could not check your session. Check your connection and try again.
          </p>
          <button type="button" className="primary-action" onClick={() => void restore()}>
            Try again
          </button>
        </div>
      </main>
    );
  }
  if (!identity) return fallback;
  return (
    <QueryClientProvider client={client}>
      <SessionContext.Provider value={{ identity, signOut }}>{children}</SessionContext.Provider>
    </QueryClientProvider>
  );
}
