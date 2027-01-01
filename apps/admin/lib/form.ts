"use client";
import { type FormEvent, useLayoutEffect, useRef, useState } from "react";
import { ApiFailure } from "./api";

export type Errors = Record<string, string>;

/**
 * One form that sends one request: fields are checked first, the first wrong one gets the focus, and a second press while
 * the first is on its way does nothing. A refusal keeps what was typed, and its first field gets the focus once the
 * request is over: while it runs, some fields are disabled and take none. The form itself says `method="post"`: sent
 * before the scripts are there, it must not put a password in the address.
 */
export function useForm(check: (values: Record<string, string>) => Errors, send: (values: Record<string, string>) => Promise<void>) {
  const [errors, setErrors] = useState<Errors>({});
  const [failed, setFailed] = useState<unknown>();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const refused = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (pending) return;
    refused.current?.focus();
    refused.current = null;
  }, [pending]);
  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const values = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value)]));
    const show = (problems: Errors) => {
      setErrors(problems);
      const first = Object.keys(problems).find((name) => form.elements.namedItem(name));
      return first === undefined ? null : (form.elements.namedItem(first) as HTMLElement);
    };
    setFailed(undefined);
    const wrong = show(check(values));
    if (wrong) return wrong.focus();
    busy.current = true;
    setPending(true);
    try {
      await send(values);
    } catch (error) {
      refused.current = error instanceof ApiFailure && error.code === "INVALID_INPUT" ? show(error.details) : null;
      if (!refused.current) setFailed(error);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return { errors, failed, pending, setFailed, onSubmit };
}

export const required = (values: Record<string, string>, messages: Errors): Errors => Object.fromEntries(Object.entries(messages).filter(([name]) => !values[name]?.trim()));
