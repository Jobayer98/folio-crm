import type { SubmitFormInput } from "@folio/contracts/capture-forms";
import type { components } from "@folio/contracts";

export type PublicForm = components["schemas"]["PublicForm"];
export type SubmittedForm = components["schemas"]["SubmittedForm"];

/** Why a call failed, with the message per question when the visitor can correct something. */
export class FormFailure extends Error {
  constructor(
    readonly status: number,
    readonly details: Record<string, string> = {},
  ) {
    super("form call failed");
  }
}

async function call<T>(path: string, init: RequestInit): Promise<T> {
  // A visitor who also uses Folio is not identified to the form: no cookie goes along.
  const answer = await fetch(path, { ...init, cache: "no-store", credentials: "omit" });
  if (!answer.ok) {
    const body: components["schemas"]["ApiError"] | null = await answer.json().catch(() => null);
    throw new FormFailure(answer.status, body?.error?.details ?? {});
  }
  return ((await answer.json()) as { data: T }).data;
}

export const publicFormApi = {
  read: (publicId: string) => call<PublicForm>(`/public/forms/${publicId}`, {}),
  submit: (publicId: string, body: SubmitFormInput) =>
    call<SubmittedForm>(`/public/forms/${publicId}/submissions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
};
