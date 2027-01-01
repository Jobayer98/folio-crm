"use client";
import { type ReactNode, useLayoutEffect, useRef } from "react";

/** Passes the focus on to the page when what is inside goes away with it, as a "Try again" does that worked. */
export function HandOver({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    return () => {
      if (node?.contains(document.activeElement)) document.getElementById("page")?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="row-wrap" ref={box}>
      {children}
    </div>
  );
}
