"use client";
import { useCallback, useLayoutEffect, useRef } from "react";

/** Whether keyboard focus was lost, to the page or to an element that is no longer shown. */
export const focusLost = () => {
  const active = document.activeElement;
  return !(active instanceof HTMLElement) || active === document.body || active.getClientRects().length === 0;
};

/**
 * Gives the keyboard its place back after an action. The control that started it is disabled meanwhile, and a browser
 * takes the focus from a disabled control for good. `otherwise` is where to go when that control is gone or still
 * disabled. Focus that is somewhere else by then stays there.
 *
 * Returns a function for the action's `onError`: it takes the ID of the field that was refused, which gets the focus
 * instead. That field is disabled until the same render, so focusing it in `onError` itself does nothing.
 */
export function useKeepFocus(pending: boolean, otherwise?: () => HTMLElement | null) {
  const held = useRef<Element | null>(null);
  const went = useRef(false);
  const refused = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (pending) {
      if (went.current) return;
      // Read in the same step that disables the control, which is before the browser takes the focus.
      held.current = document.activeElement;
      went.current = true;
      return;
    }
    if (!went.current) return;
    went.current = false;
    const control = held.current;
    held.current = null;
    const field = refused.current ? document.getElementById(refused.current) : null;
    refused.current = null;
    if (field) return field.focus();
    if (!focusLost()) return;
    if (control instanceof HTMLElement && control !== document.body) control.focus();
    if (focusLost()) otherwise?.()?.focus();
  }, [pending, otherwise]);
  return useCallback((fieldId: string) => {
    // An answer can come before the page was ever drawn as waiting. Nothing was disabled then.
    if (went.current) refused.current = fieldId;
    else document.getElementById(fieldId)?.focus();
  }, []);
}

/**
 * Takes the keyboard to the first field that was refused, in the same step in which its message is shown and the form
 * can be used again. Waiting a fixed time instead fails on a busy computer: a field that is still disabled takes no
 * focus. `find` returns that field, or null while its message is not in the page yet.
 *
 * Returns a function to call together with setting the messages.
 */
export function useFocusRefused(pending: boolean, find: () => HTMLElement | null) {
  const wanted = useRef(false);
  // After every render: the messages and the end of the request can arrive in different ones, in either order.
  useLayoutEffect(() => {
    if (!wanted.current || pending) return;
    const field = find();
    if (!field) return;
    wanted.current = false;
    field.focus();
  });
  return useCallback(() => {
    wanted.current = true;
  }, []);
}
