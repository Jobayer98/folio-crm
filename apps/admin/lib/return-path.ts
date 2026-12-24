/** A path of this site to return to after signing in; anything that could lead elsewhere becomes the start page. */
export function returnPath(value: string | null): string {
  if (!value?.startsWith("/") || /^\/[/\\]/.test(value) || /[\p{Cc}\\]/u.test(value)) return "/";
  return value;
}
export const withReturn = (page: string, path: string) => (path === "/" ? page : `${page}?next=${encodeURIComponent(path)}`);
