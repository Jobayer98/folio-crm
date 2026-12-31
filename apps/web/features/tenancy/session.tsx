"use client";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorState } from "../../components/shared/error-state";
import { Spinner } from "../../components/ui/spinner";
import {
  announceSessionChange,
  authMessage,
  authReference,
  knownIdentity,
  loadSession,
  subscribeSession,
} from "../auth/public";
import { ApiFailure, type Identity } from "./api";

interface SessionValue {
  identity: Identity;
  /** Ends the session and opens `to`, the sign-in page unless it says otherwise. */
  signOut: (to?: "/login" | "/register") => Promise<void>;
}
const SessionContext = createContext<SessionValue | null>(null);

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error("useSession must be used inside SignedIn.");
  return value;
}

function makeClient() {
  // Whatever was refused because the workspace is suspended: the list says it too, and the shell then shows the notice.
  const onError = (error: unknown) => {
    if (error instanceof ApiFailure && error.code === "WORKSPACE_SUSPENDED")
      void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === "workspaces" }, { cancelRefetch: false });
    // The plan changed while the page was open: the membership says which modules are left.
    if (error instanceof ApiFailure && error.code === "MODULE_NOT_INCLUDED")
      void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[4] === "membership" }, { cancelRefetch: false });
  };
  // The workspace began to require two-step sign-in, or it was turned off elsewhere: the membership is refused too, and
  // the set-up then takes the page's place. The membership's own refusal is that answer already.
  const onQueryError = (error: unknown, refused?: readonly unknown[]) => {
    onError(error);
    if (error instanceof ApiFailure && error.code === "MFA_SETUP_REQUIRED" && refused?.[4] !== "membership")
      void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[4] === "membership" }, { cancelRefetch: false });
  };
  const client = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => onQueryError(error, query.queryKey) }),
    mutationCache: new MutationCache({ onError: (error) => onQueryError(error) }),
    defaultOptions: {
      queries: {
        // API failures are answers (404, 403); only network failures are worth one silent retry.
        retry: (count, error) => !(error instanceof ApiFailure) && count < 1,
        refetchOnWindowFocus: false,
        staleTime: 30_000,
        // Offline, a first load fails with "Check your connection" and a retry instead of pausing behind a skeleton
        // with nothing said; a background refresh offline keeps its data.
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });
  return client;
}

/**
 * Gate for every signed-in page. Renders at once when this tab already knows the identity (just signed in) and checks
 * again behind the page; otherwise shows the page's own `fallback` until the check answers. Sends signed-out users to
 * sign in, and clears all cached data when the identity changes in this or another tab.
 */
export function SignedIn({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const router = useRouter();
  const [client] = useState(makeClient);
  const [identity, setIdentity] = useState<Identity | null | undefined>(() => knownIdentity() ?? undefined);
  const [failure, setFailure] = useState<unknown>(null);
  const [signingOut, setSigningOut] = useState(false);
  const leaving = useRef(false);
  const task = useRef<AbortController | null>(null);

  const restore = useCallback(async () => {
    task.current?.abort();
    const controller = new AbortController();
    task.current = controller;
    setFailure(null);
    try {
      const user = await loadSession({ kind: "restore" }, controller.signal);
      if (controller.signal.aborted || leaving.current) return;
      setIdentity((previous) => {
        if (previous && previous.id !== user?.id) client.clear();
        return user;
      });
      if (!user) router.replace("/login");
    } catch (cause) {
      // A failed check behind a page already shown is not reported: the page's own requests report their failures.
      if (!controller.signal.aborted) setFailure(cause);
    }
  }, [client, router]);

  useEffect(() => {
    const unsubscribe = subscribeSession(() => {
      if (leaving.current) return;
      void client.cancelQueries();
      client.clear();
      void restore();
    });
    void restore();
    return () => {
      task.current?.abort();
      unsubscribe();
      client.clear();
    };
  }, [client, restore]);

  const signOut = useCallback<SessionValue["signOut"]>(async (to = "/login") => {
    if (leaving.current) return;
    leaving.current = true;
    setSigningOut(true);
    task.current?.abort();
    try {
      await loadSession({ kind: "logout" }, new AbortController().signal);
    } catch (cause) {
      leaving.current = false;
      setSigningOut(false);
      throw cause;
    }
    await client.cancelQueries();
    announceSessionChange();
    // The page stays inert and "Signing out…" stays shown until the next page replaces it; leaving clears the cache.
    router.replace(to);
  }, [client, router]);

  if (!identity) {
    if (!failure) return fallback;
    return (
      <main className="grid min-h-svh place-items-center bg-surface-subtle p-6">
        <div className="w-full max-w-sm">
          <ErrorState
            message={
              failure instanceof TypeError
                ? "We could not check your session. Check your connection and try again."
                : authMessage(failure)
            }
            requestId={authReference(failure)}
            onRetry={() => void restore()}
          />
        </div>
      </main>
    );
  }
  return (
    <QueryClientProvider client={client}>
      <SessionContext.Provider value={{ identity, signOut }}>
        {/* One wrapper always, so starting to sign out does not remount the page. */}
        <div inert={signingOut} aria-busy={signingOut || undefined} className="contents">
          {children}
        </div>
        <div role="status" className="pointer-events-none fixed right-4 bottom-4 left-4 z-toast flex justify-end">
          {signingOut && (
            <div className="flex max-w-sm items-center gap-3 rounded-control border border-border-subtle bg-surface px-4 py-3 text-sm text-ink shadow-overlay">
              <Spinner className="text-action" />
              Signing out…
            </div>
          )}
        </div>
      </SessionContext.Provider>
    </QueryClientProvider>
  );
}
