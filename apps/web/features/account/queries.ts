"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiFailure, useSession } from "../tenancy/public";
import { accountApi } from "./api";

const statusKey = (userId: string) => ["identity", userId, "mfa"] as const;

/** `fresh` asks again even when an answer was just read. */
export function useMfaStatus({ fresh = false } = {}) {
  const { identity } = useSession();
  return useQuery({ queryKey: statusKey(identity.id), queryFn: ({ signal }) => accountApi.status(signal), refetchOnMount: fresh ? "always" : true });
}

/**
 * A change of two-step sign-in. Its answer can hold a key or recovery codes, so the cache does not keep it. `onAnswer`
 * gets it before the status is read again: the new status replaces the form that asked, and the codes come only once.
 */
export function useMfaCommand<Input, Answer>(run: (input: Input) => Promise<Answer>, onAnswer: (answer: Answer) => void) {
  const client = useQueryClient();
  const { identity } = useSession();
  const refresh = () => {
    // Whether a workspace that requires it opens can have changed as well.
    void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[2] === "workspace" && queryKey[4] === "membership" });
    return client.invalidateQueries({ queryKey: statusKey(identity.id) });
  };
  return useMutation({
    mutationFn: run,
    gcTime: 0,
    onSuccess: (answer) => {
      onAnswer(answer);
      return refresh();
    },
    // Another tab or device was faster: the page then shows how things are now.
    onError: (error) => (error instanceof ApiFailure && error.status === 409 ? refresh() : undefined),
  });
}
