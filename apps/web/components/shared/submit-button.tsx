import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../lib/cn";

type Props = Omit<ComponentProps<"button">, "type" | "children"> & {
  children: ReactNode;
  /** True while the command is in flight: the button is disabled, so the form cannot be submitted twice. */
  pending: boolean;
  /** The label while pending, a verb in progress ("Signing in…"). */
  pendingLabel: string;
  /** Optional text announced to screen readers while pending, when the label alone does not say enough. */
  pendingStatus?: string;
};

/** The primary submit button of a full-width form (auth and onboarding): native submit, 44 px, pending state. */
export function SubmitButton({ children, pending, pendingLabel, pendingStatus, disabled, className, ...props }: Props) {
  return (
    <>
      <button {...props} type="submit" className={cn("primary-action", className)} disabled={pending || disabled}>
        {pending && <span className="button-spinner" aria-hidden="true" />}
        {pending ? pendingLabel : children}
      </button>
      {pending && pendingStatus && (
        <span role="status" className="sr-only">
          {pendingStatus}
        </span>
      )}
    </>
  );
}
