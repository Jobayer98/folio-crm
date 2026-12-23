import { randomUUID } from "node:crypto";
import type { MailAddress, MailFile, OutboundMail } from "../../adapters.js";

/** One line without control characters: nothing in a value can start another header. */
const line = (value: string) => value.replace(/[\p{Cc}\p{Cs}]+/gu, " ").trim();

/** RFC 2047: text beyond ASCII as base64 words of at most 75 characters, cut between code points. */
export function encodeWords(value: string): string {
  const text = line(value);
  if (/^[\x20-\x7e]*$/.test(text) && !text.includes("=?")) return text;
  const words: string[] = [];
  let chunk = "";
  for (const char of text) {
    if (Buffer.byteLength(chunk + char) > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += char;
  }
  words.push(chunk);
  return words.map((word) => `=?UTF-8?B?${Buffer.from(word).toString("base64")}?=`).join("\r\n ");
}

function mailbox({ address, name }: MailAddress): string {
  const label = name ? line(name) : "";
  if (!label) return address;
  return /^[\x20-\x7e]*$/.test(label) ? `"${label.replace(/["\\]/g, "\\$&")}" <${address}>` : `${encodeWords(label)} <${address}>`;
}

const base64Lines = (bytes: Buffer) => bytes.toString("base64").replace(/.{76}/g, "$&\r\n");

/** The name of a file: quoted when it is ASCII, else RFC 2231, percent-encoded in pieces that keep lines short. */
function fileNameOf(name: string): string {
  const text = line(name);
  if (/^[\x20-\x7e]*$/.test(text)) return `;\r\n filename="${text.replace(/["\\]/g, "\\$&")}"`;
  const pieces = [""];
  for (const char of text) {
    const code = /^[A-Za-z0-9._-]$/.test(char) ? char : [...Buffer.from(char)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, "0")}`).join("");
    if ((pieces.at(-1) as string).length + code.length > 50) pieces.push("");
    pieces[pieces.length - 1] += code;
  }
  return pieces.map((piece, index) => `;\r\n filename*${index}*=${index === 0 ? "UTF-8''" : ""}${piece}`).join("");
}

const filePart = (file: MailFile) =>
  `Content-Type: ${line(file.type)}\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment${fileNameOf(file.name)}\r\n\r\n${base64Lines(file.content)}\r\n`;

/** An email as RFC 5322 text: plain UTF-8, base64, with the Message-ID Folio chose, and its files as further parts. */
export function rfcMessage(mail: OutboundMail, date = new Date()): Buffer {
  const id = (value: string) => `<${line(value).replace(/[<>\s]/g, "")}>`;
  const headers = [
    `From: ${mailbox(mail.from)}`,
    `To: ${mail.to.map(line).join(",\r\n ")}`,
    ...(mail.cc.length ? [`Cc: ${mail.cc.map(line).join(",\r\n ")}`] : []),
    `Subject: ${encodeWords(mail.subject)}`,
    `Message-ID: ${id(mail.rfcMessageId)}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${id(mail.inReplyTo)}`] : []),
    ...(mail.references?.length ? [`References: ${mail.references.map(id).join("\r\n ")}`] : []),
    `Date: ${date.toUTCString().replace("GMT", "+0000")}`,
    "MIME-Version: 1.0",
  ];
  const text = `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(Buffer.from(mail.text.replace(/\r?\n/g, "\r\n")))}\r\n`;
  const head = headers.join("\r\n");
  if (!mail.attachments?.length) return Buffer.from(`${head}\r\n${text}`);
  // Base64 has no hyphen, so no part can hold the boundary.
  const boundary = `folio-${randomUUID()}`;
  const parts = [text, ...mail.attachments.map(filePart)].map((part) => `--${boundary}\r\n${part}`);
  return Buffer.from(`${head}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${parts.join("")}--${boundary}--\r\n`);
}

/** Bytes as text: UTF-8 when they are valid UTF-8, else the declared charset, else UTF-8 with replacements. */
export function decodeText(bytes: Buffer, charset?: string): string {
  for (const label of ["utf-8", charset]) {
    if (!label) continue;
    try {
      return new TextDecoder(label, { fatal: true }).decode(bytes);
    } catch {
      // Not valid in this charset, or a charset the platform does not know: try the next.
    }
  }
  return bytes.toString("utf8");
}

/** RFC 2047 words in a header back to text; anything else stays as it is. */
export function decodeWords(value: string): string {
  return value
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([\w-]{1,40})\?([bq])\?([^?\s]*)\?=/gi, (_, charset: string, encoding: string, data: string) => {
      const bytes =
        encoding.toLowerCase() === "b"
          ? Buffer.from(data, "base64")
          : Buffer.from(data.replace(/_/g, " ").replace(/=([0-9a-f]{2})/gi, (__, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))), "latin1");
      return decodeText(bytes, charset);
    });
}

/** A character that was inside quotes, for finding the address: only what stands outside them can be one. */
const QUOTED = "\0";
const ADDRESS = /^[^\s@<>\0]+@[^\s@<>\0]+$/;

/** The addresses of a header such as `"Tanaka, Mei" <mei@x.test>, ops@x.test`. Quotes and comments keep their commas. */
export function parseAddresses(header: string | undefined): MailAddress[] {
  return addressEntries(header).filter((entry) => entry !== null);
}

/** The one a message says it is from: the header's first entry, or nothing when that is not a plain address. */
export function parseSender(header: string | undefined): MailAddress | undefined {
  return addressEntries(header)[0] ?? undefined;
}

/**
 * A header's entries in order; null for one without an address Folio can compare. An address whose local part is quoted
 * is legal but can read like another person's, so it counts as none.
 */
function addressEntries(header: string | undefined): Array<MailAddress | null> {
  // The text, and beside it the same with every quoted character masked, position by position.
  const parts: Array<{ text: string; plain: string }> = [];
  let part = "";
  let plain = "";
  const add = (char: string, hidden: boolean) => {
    part += char;
    plain += hidden ? QUOTED.repeat(char.length) : char;
  };
  let quoted = false;
  let depth = 0;
  const value = header ?? "";
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i] as string;
    if (quoted && char === "\\") {
      add(value[i + 1] ?? "", true);
      i += 1;
      continue;
    }
    if (char === '"' && depth === 0) {
      quoted = !quoted;
      add(QUOTED, true);
    }
    else if (!quoted && char === "(") depth += 1;
    else if (!quoted && char === ")" && depth > 0) depth -= 1;
    else if (!quoted && depth === 0 && (char === "," || char === ";")) {
      parts.push({ text: part, plain });
      part = "";
      plain = "";
    } else if (depth === 0) add(char, quoted);
  }
  parts.push({ text: part, plain });
  return parts.map((entry): MailAddress | null => {
    const angle = entry.plain.lastIndexOf("<");
    const end = entry.plain.indexOf(">", angle);
    if (angle >= 0 && end > angle) {
      const name = decodeWords(entry.text.slice(0, angle).replaceAll(QUOTED, "").trim());
      const address = entry.plain.slice(angle + 1, end).trim().toLowerCase();
      return ADDRESS.test(address) ? { address, ...(name ? { name } : {}) } : null;
    }
    // A group's label ("Team: a@x.test") is not part of the address.
    const address = entry.plain.slice(entry.plain.lastIndexOf(":") + 1).trim().toLowerCase();
    return ADDRESS.test(address) ? { address } : null;
  });
}

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const HTML_CHARS = 1_000_000;
/** Elements whose content is not text to read. */
const HIDDEN = new Set(["style", "script", "head", "title"]);
const BREAKS = new Set(["br", "/p", "/div", "/tr", "/h1", "/h2", "/h3", "/h4", "/h5", "/h6", "/li", "/table", "/blockquote"]);

function entity(whole: string, decimal?: string, hex?: string, name?: string): string {
  if (name) return entities[name.toLowerCase()] ?? whole;
  const point = decimal ? Number(decimal) : Number.parseInt(hex ?? "", 16);
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : "";
}

/**
 * Readable text for an email that has only HTML. It is for reading and search: the result is always treated as plain
 * text, never as markup. The input is hostile, so it is read once from start to end: no expression looks back over it.
 */
export function textOfHtml(html: string): string {
  const source = html.slice(0, HTML_CHARS);
  // Only ASCII letters change, so positions in both strings stay the same.
  const lower = source.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
  const out: string[] = [];
  let i = 0;
  while (i < source.length) {
    const open = source.indexOf("<", i);
    out.push(source.slice(i, open < 0 ? undefined : open).replace(/\s+/g, " "));
    if (open < 0) break;
    if (lower.startsWith("<!--", open)) {
      const end = lower.indexOf("-->", open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const name = /^\/?[a-z][a-z0-9]{0,20}/.exec(lower.slice(open + 1, open + 24))?.[0];
    if (!name && lower[open + 1] !== "!" && lower[open + 1] !== "?") {
      out.push("<");
      i = open + 1;
      continue;
    }
    const close = source.indexOf(">", open);
    if (close < 0) break;
    i = close + 1;
    if (name && HIDDEN.has(name)) {
      const end = lower.indexOf(`</${name}`, i);
      if (end < 0) break;
      i = end;
    } else if (name && BREAKS.has(name)) out.push("\n");
    else if (name === "li") out.push("- ");
  }
  return out
    .join("")
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,8}));/gi, entity)
    .split("\n")
    .map((text) => text.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
