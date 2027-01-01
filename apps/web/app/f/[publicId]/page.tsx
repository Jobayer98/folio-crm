import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FormFrame } from "./frame";
import { type PublicForm, PublicFormView } from "../../../features/public-form/public";
import { apiOrigin, onBehalfOf } from "../../../lib/api-origin";

type Props = { params: Promise<{ publicId: string }> };

/** The form as it is now; null when the address leads to none, whatever the reason. */
const load = cache(async (publicId: string): Promise<PublicForm | null | "unavailable"> => {
  if (!/^[A-Za-z0-9_-]{22}$/.test(publicId)) return null;
  try {
    const answer = await fetch(`${apiOrigin()}/public/forms/${publicId}`, { cache: "no-store", headers: onBehalfOf(await headers()), signal: AbortSignal.timeout(5000) });
    if (answer.status === 404) return null;
    return answer.ok ? ((await answer.json()) as { data: PublicForm }).data : "unavailable";
  } catch {
    return "unavailable";
  }
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const form = await load((await params).publicId);
  // A form is reached from its owner's own link; search engines would only bring strangers to it.
  const robots = { index: false, follow: false };
  if (form === null) return { title: { absolute: "Form not found" }, robots };
  return { title: { absolute: form === "unavailable" ? "Form not available" : `${form.title} · ${form.workspaceName}` }, robots };
}

/** A web form's public page: no session, no cookie. `proxy.ts` limits which sites may frame it. */
export default async function PublicFormPage({ params }: Props) {
  const { publicId } = await params;
  const form = await load(publicId);
  if (!form) notFound();
  const embedded = (await headers()).get("sec-fetch-dest") === "iframe";
  return (
    <FormFrame embedded={embedded}>
      {form === "unavailable" ? (
        <div className="grid justify-items-start gap-3">
          <h1 className="m-0 text-xl font-semibold text-ink">This form can't be shown right now</h1>
          <p className="m-0 text-ink-muted">Try again in a moment.</p>
          <a href={`/f/${publicId}`} className="text-sm font-medium">
            Try again
          </a>
        </div>
      ) : (
        <PublicFormView publicId={publicId} form={form} />
      )}
    </FormFrame>
  );
}
