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
    refused.current = fieldId;
  }, []);
}
