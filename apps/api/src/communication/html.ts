import sanitize from "sanitize-html";

/** Sanitized HTML is kept up to this many bytes (BR-COM-013, `[OPEN]` until measured); a larger email shows its text. */
const HTML_BYTES = 1_048_576;
/** Input beyond this is not parsed at all: the parser's work grows with it. */
const SOURCE_CHARS = 4_000_000;
/** Where a remote image's address waits until the reader asks to see images. Written by Folio only. */
const REMOTE = "data-folio-src";

const size = /^(?:\d{1,4}(?:\.\d{1,3})?(?:px|pt|em|rem|%)|0|auto)(?:\s+(?:\d{1,4}(?:\.\d{1,3})?(?:px|pt|em|rem|%)|0|auto)){0,3}$/i;
const color = /^(?:#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s,.%]{1,40}\))$/i;
const word = /^[a-z-]{1,30}$/i;
const border = /^(?:\d{1,3}(?:px|pt)?\s+)?(?:none|solid|dashed|dotted|double)(?:\s+(?:#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\([\d\s,.%]{1,40}\)))?$/i;
/** Only properties that lay out text and tables; none takes an address, moves an element over another, or hides one. */
const styles = {
  color: [color],
  "background-color": [color],
  "font-family": [/^[\w\s,'"-]{1,200}$/],
  "font-size": [size, word],
  "font-weight": [/^(?:\d{3}|[a-z]{4,7})$/i],
  "font-style": [word],
  "text-align": [word],
  "text-decoration": [word],
  "vertical-align": [word],
  "line-height": [size, /^\d{1,2}(?:\.\d{1,3})?$/],
  "white-space": [word],
  width: [size],
  "max-width": [size],
  height: [size],
  margin: [size],
  "margin-top": [size],
  "margin-right": [size],
  "margin-bottom": [size],
  "margin-left": [size],
  padding: [size],
  "padding-top": [size],
  "padding-right": [size],
  "padding-bottom": [size],
  "padding-left": [size],
  border: [border],
  "border-top": [border],
  "border-bottom": [border],
  "border-left": [border],
  "border-right": [border],
  "border-collapse": [word],
  "border-radius": [size],
};

const options: sanitize.IOptions = {
  allowedTags: [
    "a", "abbr", "b", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup", "dd", "del", "div", "dl", "dt", "em", "font", "h1", "h2", "h3",
    "h4", "h5", "h6", "hr", "i", "img", "ins", "li", "ol", "p", "pre", "q", "s", "small", "span", "strike", "strong", "sub", "sup", "table", "tbody", "td",
    "tfoot", "th", "thead", "tr", "tt", "u", "ul",
  ],
  allowedAttributes: {
    "*": ["style", "align", "valign", "dir", "lang"],
    a: ["href", "title", "target", "rel"],
    img: [REMOTE, "alt", "width", "height"],
    table: ["width", "border", "cellpadding", "cellspacing", "bgcolor"],
    td: ["width", "height", "colspan", "rowspan", "bgcolor"],
    th: ["width", "height", "colspan", "rowspan", "bgcolor"],
    tr: ["bgcolor"],
    col: ["width", "span"],
    font: ["color", "size", "face"],
    ol: ["start", "type"],
  },
  allowedStyles: { "*": styles },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesAppliedToAttributes: ["href", REMOTE],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  // The content of these is not text to read, so it goes with them.
  nonTextTags: ["style", "script", "textarea", "option", "noscript", "title", "head", "template", "xmp", "svg", "math"],
  nestingLimit: 100,
  transformTags: {
    a: (tagName, { href, title }) => ({
      tagName,
      attribs: { ...(href ? { href } : {}), ...(title ? { title } : {}), target: "_blank", rel: "noopener noreferrer nofollow" },
    }),
    // Any address an email itself puts in Folio's attribute is dropped. Images inside the email (cid:) are attachments.
    img: (tagName, { src = "", alt, width, height }) => ({
      tagName,
      attribs: {
        ...(/^https?:\/\//i.test(src.trim()) ? { [REMOTE]: src.trim() } : {}),
        ...(alt ? { alt } : {}),
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
      },
    }),
  },
  // An image with nothing to show and nothing to say is a tracking pixel or a missing attachment.
  exclusiveFilter: ({ tag, attribs }) => tag === "img" && !attribs[REMOTE] && !attribs.alt,
};

/**
 * An email's HTML as Folio stores and shows it (BR-COM-012): an allowlist of text and table markup, with no script,
 * style element, event handler, form, frame or address other than http, https and mailto, and with every remote image
 * put aside. Null when nothing is left, or when it is too large to keep.
 */
export function cleanHtml(html: string): string | null {
  if (html.length > SOURCE_CHARS) return null;
  const clean = sanitize(html, options).trim();
  return clean === "" || Buffer.byteLength(clean) > HTML_BYTES ? null : clean;
}

/** What cleaned HTML contains when it has remote images waiting for the reader's choice. */
export const REMOTE_IMAGE = `${REMOTE}="`;

/**
 * The document a sandboxed frame shows, with its Content-Security-Policy. Even if a script survived cleaning, the policy
 * would not run it; images load only when `images` is true, and only over https.
 */
export function emailDocument(clean: string, images: boolean): { body: string; policy: string } {
  const shown = images ? clean.replaceAll(REMOTE_IMAGE, 'src="') : clean;
  return {
    body: `<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Email</title><style>body{margin:0;font:14px/1.5 system-ui,sans-serif;color:#1c1d21;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{max-width:100%}blockquote{margin:0 0 0 8px;padding-left:12px;border-left:2px solid #d9dbe1}</style></head><body>${shown}</body></html>`,
    policy: `default-src 'none'; style-src 'unsafe-inline'; img-src ${images ? "https:" : "'none'"}; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-same-origin allow-popups allow-popups-to-escape-sandbox`,
  };
}
