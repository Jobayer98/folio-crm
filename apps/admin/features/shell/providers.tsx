"use client";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Tooltip } from "radix-ui";
import { type ReactNode, useState } from "react";
import { ToastProvider } from "../../components/overlays";
import { ApiFailure } from "../../lib/api";
import { withReturn } from "../../lib/return-path";

/** A session that is over leaves the page at once, with everything it showed, and comes back to it after signing in. */
function leaveWhenSignedOut(error: unknown) {
  if (!(error instanceof ApiFailure) || error.status !== 401 || error.code === "INVALID_CODE") return;
  const page = error.code === "SESSION_EXPIRED" ? "/session-expired" : "/login";
  window.location.replace(withReturn(page, `${window.location.pathname}${window.location.search}`));
}

/** For the pages behind the sign-in. A signed-out page handles its own 401, which there is an answer and not an end. */
const newClient = () =>
  new QueryClient({
    queryCache: new QueryCache({ onError: leaveWhenSignedOut }),
    mutationCache: new MutationCache({ onError: leaveWhenSignedOut }),
    defaultOptions: {
      queries: {
        // An answer such as 403 or 404 stays the same; only a broken connection is worth one silent retry.
        retry: (count, error) => !(error instanceof ApiFailure) && count < 1,
        staleTime: 30_000,
        networkMode: "always",
      },
      mutations: { retry: false, networkMode: "always" },
    },
  });

export function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(newClient);
  return (
    <QueryClientProvider client={client}>
      <Tooltip.Provider delayDuration={300}>
        <ToastProvider>{children}</ToastProvider>
      </Tooltip.Provider>
    </QueryClientProvider>
  );
}
