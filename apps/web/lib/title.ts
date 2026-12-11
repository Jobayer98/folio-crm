"use client";
import { useEffect } from "react";

/**
 * Names the browser tab after the record once it has loaded, so tabs of different records can be told apart. The
 * route's own title ("Company") shows until then.
 */
export function useRecordTitle(name: string | undefined) {
  useEffect(() => {
    if (name) document.title = `${name} · Folio CRM`;
  }, [name]);
}
