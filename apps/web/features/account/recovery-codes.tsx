"use client";
import { Copy, Download, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { usePlatform } from "../../lib/platform-context";
import { saveFile } from "../data-transfer/public";

/** New recovery codes, the only time they can be seen. Leaving asks first until they are said to be saved. */
export function RecoveryCodes({ codes, onDone }: { codes: readonly string[]; onDone: () => void }) {
  const platform = usePlatform().name;
  const [saved, setSaved] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  // It takes the place of the form that was just sent.
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (saved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saved]);
  const text = codes.join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setSaid("Codes copied.");
    } catch {
      setSaid("The codes could not be copied. Download them or write them down.");
    }
  };
  return (
    <div className="grid gap-4">
      <div className="flex items-start gap-3 rounded-surface border border-warning/30 bg-warning-tint px-4 py-3">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
        <div className="grid min-w-0 gap-0.5">
          <h3 ref={heading} tabIndex={-1} className="m-0 text-sm font-medium text-ink outline-none">
            Save your recovery codes now
          </h3>
          <p className="m-0 text-ink-muted">If you lose your phone, each code signs you in once. They are shown only this time.</p>
        </div>
      </div>
      <ol aria-label="Recovery codes" className="m-0 grid max-w-sm list-none grid-cols-2 gap-x-6 gap-y-2 p-0">
        {codes.map((code) => (
          <li key={code}>
            <code className="font-mono text-base text-ink">{code}</code>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void copy()}>
          <Copy aria-hidden="true" />
          Copy codes
        </Button>
        <Button size="sm" onClick={() => saveFile(new Blob([`${platform} recovery codes. Each works once.\n\n${text}\n`], { type: "text/plain" }), "folio-recovery-codes.txt")}>
          <Download aria-hidden="true" />
          Download
        </Button>
        <span role="status" className="text-ink-muted">
          {said}
        </span>
      </div>
      <label htmlFor="codes-saved" className="flex items-center gap-2 text-ink">
        <Checkbox id="codes-saved" checked={saved} onCheckedChange={(value) => setSaved(value === true)} />
        I have saved these codes somewhere safe
      </label>
      <div>
        <Button variant="primary" disabled={!saved} onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}
