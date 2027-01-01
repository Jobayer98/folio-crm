// What a filter says while the one it names is not among its choices.

/** A member from a link: the reader under their own ID, someone whose name is on its way, or someone who left. */
export function unlistedMember(chosen: string, me: string | undefined, loading: boolean): string | undefined {
  if (!chosen) return undefined;
  if (chosen === me) return "Me";
  return loading ? "Loading…" : "Another member";
}

export const unlistedTeam = (loading: boolean) => (loading ? "Loading…" : "Another team");
