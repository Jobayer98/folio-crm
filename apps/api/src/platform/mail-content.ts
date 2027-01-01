/** One paragraph, in which a line break stays one, or a link on a line of its own. */
export type MailBlock = string | { label: string; url: string };

const LINK = "color:#1d4ed8";
const END = "</body></html>";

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
    return `<p style="margin:0 0 16px"><a href="${escapeHtml(block.url)}" style="${LINK}">${escapeHtml(block.label)}</a></p>`;
  });
  return {
    text,
    html:
      '<!doctype html><html lang="en"><body style="margin:0;padding:24px;font:16px/1.5 Arial,sans-serif;color:#111827">' +
      `${paragraphs.join("")}${END}`,
  };
}

/**
 * An email in Folio's own colour and with the line that staff put below every email. Both parts came from `mailBody`; the
 * footer is escaped like the rest. Without either the email stays as it is.
 */
export function branded<Message extends { text: string; html: string }>(message: Message, { accentColor, emailFooter }: { accentColor: string | null; emailFooter: string }): Message {
  let { text, html } = message;
  if (accentColor) html = html.replaceAll(`style="${LINK}"`, `style="color:${accentColor}"`);
  if (emailFooter) {
    text = `${text}\n\n${emailFooter}`;
    const line = `<p style="margin:24px 0 0;font-size:13px;color:#4b5563">${escapeHtml(emailFooter).replaceAll("\n", "<br>")}</p>`;
    html = html.endsWith(END) ? `${html.slice(0, -END.length)}${line}${END}` : html;
  }
  return { ...message, text, html };
}
