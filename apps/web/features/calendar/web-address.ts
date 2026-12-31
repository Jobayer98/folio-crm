/** The address of a link typed as the location, or null. Only web addresses become links. */
export function webAddress(location: string): string | null {
  if (!/^https?:\/\/\S+$/i.test(location)) return null;
  try {
    return new URL(location).href;
  } catch {
    return null;
  }
}
