"use client";
import { useCallback, useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};
const read = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be switched off; the choice then lasts as long as the page.
    return null;
  }
};

/** A choice about the look of this browser, such as a closed sidebar. Nothing about customers is ever kept here. */
export function useStored(name: string): [string | null, (value: string) => void] {
  const key = `folio-admin.${name}`;
  const value = useSyncExternalStore(subscribe, () => read(key), () => null);
  const store = useCallback(
    (next: string) => {
      try {
        window.localStorage.setItem(key, next);
      } catch {
        return;
      }
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, store];
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (listener) => {
        const media = window.matchMedia(query);
        media.addEventListener("change", listener);
        return () => media.removeEventListener("change", listener);
      },
      [query],
    ),
    () => window.matchMedia(query).matches,
    () => false,
  );
}
