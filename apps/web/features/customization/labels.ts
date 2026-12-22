import { ApiFailure, failureMessage } from "../tenancy/public";
import type { OptionSetPurpose } from "./api";

/** How each pick list is named on the Customization page. */
export const setCopy: Record<OptionSetPurpose, { title: string; singular: string; description: string }> = {
  LEAD_SOURCE: {
    title: "Lead sources",
    singular: "source",
    description: "Where a lead came from. Keys never change, so reports and imports stay correct when you rename.",
  },
  LIFECYCLE_STAGE: {
    title: "Lifecycle stages",
    singular: "stage",
    description: "Tells prospects from customers on contacts and companies. Nothing changes a stage automatically.",
  },
};

const messages: Record<string, string> = {
  OPTION_LIMIT: "A list holds at most 100 options, archived ones included.",
  LAST_ACTIVE_OPTION: "A list keeps at least one active option. Add or restore another first.",
  VERSION_CONFLICT: "Someone changed this list while you were editing. The latest options are shown.",
  ALREADY_ARCHIVED: "This option was already archived. The latest options are shown.",
  NOT_ARCHIVED: "This option is not archived any more. The latest options are shown.",
};

/** A Customization failure in words: the rule the server named, otherwise the shared message. */
export function customizationFailure(error: unknown): { message: string; requestId?: string | undefined } | null {
  if (!error) return null;
  if (error instanceof ApiFailure) {
    if (error.code === "OPTION_IN_USE_AS_DEFAULT") {
      const uses = Number(error.details.uses ?? 0);
      const message =
        uses === 1
          ? "This option is the default of 1 setting, such as a lead capture source. Change it first."
          : `This option is the default of ${uses} settings, such as lead capture sources. Change them first.`;
      return { message, requestId: error.requestId };
    }
    return { message: messages[error.code] ?? error.message, requestId: error.requestId };
  }
  return { message: failureMessage(error) };
}
