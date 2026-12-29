/** One paragraph, in which a line break stays one, or a link on a line of its own. */
export type MailBlock = string | { label: string; url: string };

const escapes: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => escapes[char] ?? char);

/**
 * The plain-text and HTML parts of an email, from the same blocks. Every block is escaped whole, so a name or title in
 * it can only ever be text; there is no way to pass markup. No images, tracking or rewritten links.
 */
export function mailBody(blocks: readonly MailBlock[]): { text: string; html: string } {
  const text = blocks.map((block) => (typeof block === "string" ? block : `${block.label}: ${block.url}`)).join("\n\n");
  const paragraphs = blocks.map((block) => {
    if (typeof block === "string") return `<p style="margin:0 0 16px">${escapeHtml(block).replaceAll("\n", "<br>")}</p>`;
    if (!/^https?:\/\//.test(block.url)) throw new Error("An email link must be an http or https address.");
    return `<p style="margin:0 0 16px"><a href="${escapeHtml(block.url)}" style="color:#1d4ed8">${escapeHtml(block.label)}</a></p>`;
  });
  return {
    text,
    html:
      '<!doctype html><html lang="en"><body style="margin:0;padding:24px;font:16px/1.5 Arial,sans-serif;color:#111827">' +
      `${paragraphs.join("")}</body></html>`,
  };
}
