import type { components } from "@folio/contracts";

export type Schema = components["schemas"];

/** An answer of the console's API that says no. A request without an answer throws a TypeError instead. */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** What is wrong per field, or facts such as the attempts left. */
    readonly details: Readonly<Record<string, string>>,
    readonly requestId?: string,
    /** Seconds from the server's Retry-After header. */
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}

async function failure(response: Response): Promise<ApiFailure> {
  const body: Schema["ApiError"] | null = await response.json().catch(() => null);
  const wait = Number(response.headers.get("Retry-After"));
  return new ApiFailure(
    response.status,
    body?.error?.code ?? "UNKNOWN",
    body?.error?.message ?? "Could not complete the request.",
    body?.error?.details ?? {},
    body?.error?.requestId,
    wait > 0 ? wait : undefined,
  );
}

/** What to say about any failure, in words the reader can act on. */
export function failureText(error: unknown): string {
  if (error instanceof ApiFailure) {
    if (error.code === "RATE_LIMITED") {
      const minutes = Math.ceil((error.retryAfter ?? 60) / 60);
      return `Too many attempts. Try again in ${minutes <= 1 ? "about a minute" : `about ${minutes} minutes`}.`;
    }
    if (error.code === "INVALID_INPUT") return "Check the marked fields.";
    // It says that nothing was changed, which matters where money is concerned.
    if (error.code === "PAYMENT_PROVIDER_UNAVAILABLE") return error.message;
    if (error.status >= 500) return "The service did not answer as expected. Try again.";
    return error.message;
  }
  return "Folio could not be reached. Check your connection and try again.";
}

/** The address names nothing: there is no such thing, or the ID is not one. */
export const isMissing = (error: unknown) => error instanceof ApiFailure && (error.status === 404 || error.status === 400);

/** The reference to give when reporting a failure that is not the reader's to fix. */
export const failureReference = (error: unknown) => (error instanceof ApiFailure && error.status >= 500 ? error.requestId : undefined);

let proof: Promise<string> | undefined;
function csrfToken(): Promise<string> {
  proof ??= fetch("/api/v1/operator/csrf", { cache: "no-store" })
    .then(async (response) => {
      if (!response.ok) throw await failure(response);
      return ((await response.json()) as Schema["CsrfResponse"]).data.token;
    })
    .catch((error: unknown) => {
      proof = undefined;
      throw error;
    });
  return proof;
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

const LEFT_ALONE_MS = 60_000;
let lastTouch = Date.now();
if (typeof window !== "undefined") {
  const touched = () => {
    lastTouch = Date.now();
  };
  for (const event of ["pointerdown", "pointermove", "keydown", "wheel"]) window.addEventListener(event, touched, { passive: true, capture: true });
}
/** A page that refreshes itself while nobody is there must not keep the session alive. */
const unattended = (): Record<string, string> => (Date.now() - lastTouch > LEFT_ALONE_MS ? { "X-Folio-Unattended": "1" } : {});

/** Calls an operation of the console and returns the whole answer; `undefined` for one without a body. */
export async function api<T = void>(method: Method, path: string, { body, signal }: { body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const send = async () =>
    fetch(`/api/v1/operator/${path}`, {
      method,
      cache: "no-store",
      signal: signal ?? null,
      ...(method === "GET"
        ? { headers: unattended() }
        : {
            headers: { "X-CSRF-Token": await csrfToken(), "Content-Type": "application/json" },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          }),
    });
  let response = await send();
  if (!response.ok) {
    let refused = await failure(response);
    // The browser's proof ends with its cookie. The refused request did nothing, so it may be sent again once.
    if (refused.code === "FORBIDDEN" && method !== "GET") {
      proof = undefined;
      response = await send();
      if (response.ok) return read<T>(response);
      refused = await failure(response);
    }
    throw refused;
  }
  return read<T>(response);
}

/** Fetches a list as CSV: the file's text, and whether it holds every matching row. */
export async function csv(path: string): Promise<{ text: string; rows: number; complete: boolean }> {
  const response = await fetch(`/api/v1/operator/${path}`, { cache: "no-store" });
  if (!response.ok) throw await failure(response);
  return { text: await response.text(), rows: Number(response.headers.get("X-Export-Rows")), complete: response.headers.get("X-Export-Complete") === "true" };
}
const read = async <T>(response: Response) => (response.status === 202 || response.status === 204 ? undefined : await response.json()) as T;
