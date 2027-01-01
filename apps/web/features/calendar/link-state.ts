// How a linked calendar is doing, in words. Imports nothing, so it is tested without a browser.

export interface LinkState {
  label: string;
  tone: "success" | "warning" | "neutral" | "info";
  /** What to tell besides the time of the last sync. */
  detail: string | null;
}

const states: Record<string, LinkState> = {
  CONNECTING: { label: "Connecting", tone: "info", detail: "Your meetings are on their way. This takes a minute or two." },
  OK: { label: "Up to date", tone: "success", detail: null },
  DELAYED: { label: "Delayed", tone: "warning", detail: "Folio can't reach this calendar right now and keeps trying. Your meetings in Folio are safe." },
  NEEDS_REAUTH: { label: "Reconnect needed", tone: "warning", detail: "Folio no longer has access. Reconnect to go on." },
  SUSPENDED: { label: "Suspended", tone: "neutral", detail: "Nothing syncs while the workspace is suspended." },
};

export function linkState({ health, lastErrorCode }: { health: string; lastErrorCode: string | null }): LinkState {
  const state = states[health] ?? { label: "Unknown", tone: "neutral" as const, detail: null };
  if (lastErrorCode === "PROVIDER_DISABLED" && health === "DELAYED") return { ...state, detail: "Folio has switched this provider off for now. Syncing goes on once it is back." };
  // The rest is up to date, but the member should know that one meeting is missing there.
  if (lastErrorCode === "EVENT_REFUSED" && health === "OK") return { ...state, tone: "warning", label: "Partly synced", detail: "The calendar did not accept at least one meeting. Folio tries it again when the meeting changes." };
  return state;
}
