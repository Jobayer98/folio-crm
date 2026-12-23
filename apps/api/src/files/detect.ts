import type { Readable } from "node:stream";
import { inflateRawSync } from "node:zlib";
import { fileTypes, type FileExtension, type FileType } from "@folio/contracts/files";

/** The content is not what its name says, or is nothing that may be attached (BR-FIL-002). */
export class FileRefused extends Error {}

const HEAD = 1024;
/** Enough for the directory of any real Office file; one that needs more is refused. */
const TAIL = 1024 * 1024;
const CONTENT_TYPES = "[content_types].xml";
const MAX_CONTENT_TYPES = 1024 * 1024;

const starts = (head: Buffer, ...bytes: number[]) => bytes.every((byte, index) => head[index] === byte);
const ascii = (head: Buffer, from: number, to: number) => head.toString("latin1", from, to);

type Signature = FileType | "zip" | "text";

/** What the first bytes say the content is. "text" is what is left; only reading all of it proves it. */
function signature(head: Buffer): Signature {
  if (ascii(head, 0, 5) === "%PDF-") return fileTypes.pdf;
  if (starts(head, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return fileTypes.png;
  if (starts(head, 0xff, 0xd8, 0xff)) return fileTypes.jpg;
  if (/^GIF8[79]a$/.test(ascii(head, 0, 6))) return fileTypes.gif;
  if (ascii(head, 0, 4) === "RIFF" && ascii(head, 8, 12) === "WEBP") return fileTypes.webp;
  if (starts(head, 0x50, 0x4b, 0x03, 0x04)) return "zip";
  return "text";
}

/** Text a browser would take for a page or a drawing: never accepted, whatever the name says. */
const markup = /^[\s\ufeff]*<(?:!doctype|!--|\?xml|html|head|body|script|style|iframe|svg|title|table|div|img|a|p|br|h1)[\s>/-]/i;

/** Bytes no text file has: control characters other than tab, line feed, form feed and carriage return. */
const binary = new Uint8Array(256).map((_, byte) => (byte === 0x7f || (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0c && byte !== 0x0d) ? 1 : 0));

/**
 * Watches a file on its way to the store and refuses it as soon as its content cannot be what `extension` stands for.
 * Holds the first bytes, and for an Office file the last megabyte, never the whole file.
 */
export class ContentCheck {
  private head = Buffer.alloc(0);
  private tail: Buffer[] = [];
  private tailBytes = 0;
  private size = 0;
  private kind: Signature | undefined;
  private readonly expected: FileType;

  constructor(private readonly extension: FileExtension) {
    this.expected = fileTypes[extension];
  }

  /** Passes `body` on unchanged. Throws `FileRefused`. */
  async *watch(body: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    for await (const chunk of body) {
      this.take(chunk);
      yield chunk;
    }
    if (this.size === 0) throw new FileRefused("The file is empty.");
    this.decide();
  }

  private take(chunk: Buffer) {
    this.size += chunk.length;
    if (this.kind === undefined) {
      const before = this.head.length;
      this.head = Buffer.concat([this.head, chunk.subarray(0, HEAD - before)]);
      // Text is checked from its first byte, so what the head held back is read here.
      if (this.head.length === HEAD) this.decide();
      if (this.kind === "text") this.readText(chunk.subarray(Math.min(chunk.length, HEAD - before)));
    } else if (this.kind === "text") this.readText(chunk);
    if (this.kind === undefined || this.kind === "zip") this.keepTail(chunk);
  }

  private decide() {
    if (this.kind !== undefined) return;
    this.kind = signature(this.head);
    const agrees = this.kind === "text" ? this.expected === fileTypes.txt || this.expected === fileTypes.csv : this.kind === "zip" ? officeParts[this.extension] !== undefined : this.kind === this.expected;
    if (!agrees) throw new FileRefused("The content does not match the name.");
    if (this.kind === "text") {
      if (markup.test(this.head.toString("latin1").replace(/^\u00ef\u00bb\u00bf/, ""))) throw new FileRefused("Web pages and drawings are not accepted.");
      this.readText(this.head);
    }
  }

  private readText(bytes: Buffer) {
    for (const byte of bytes) if (binary[byte]) throw new FileRefused("The content is not text.");
  }

  private keepTail(chunk: Buffer) {
    this.tail.push(chunk);
    this.tailBytes += chunk.length;
    while (this.tail[0] && this.tailBytes - this.tail[0].length >= TAIL) this.tailBytes -= this.tail.shift()?.length ?? 0;
  }

  /** The type, once all of the file is stored. `open` reads it again: an Office file says inside what it is. */
  async type(open: () => Promise<Readable>): Promise<FileType> {
    if (this.kind === "zip") await this.checkOffice(open);
    return this.expected;
  }

  private async checkOffice(open: () => Promise<Readable>) {
    const entries = directory(Buffer.concat(this.tail), this.size);
    const part = officeParts[this.extension];
    const names = new Set(entries.map((entry) => entry.name.toLowerCase()));
    if (!part || !names.has(part.main)) throw new FileRefused("The content does not match the name.");
    // Macros live in a VBA project, or in the older macro sheets of a workbook.
    if ([...names].some((name) => /(?:^|\/)vba[^/]*\.(?:bin|xml)$|(?:^|\/)(?:macrosheets|dialogsheets)\//.test(name))) throw new FileRefused("Files with macros are not accepted.");
    const types = entries.filter((entry) => entry.name.toLowerCase() === CONTENT_TYPES);
    const [entry] = types;
    if (!entry || types.length !== 1) throw new FileRefused("The content does not match the name.");
    const declared = await readEntry(entry, open);
    // Written another way than Office writes it, a type could be spelled so that the next check misses it.
    if (/&#|<!/.test(declared)) throw broken();
    if (/macroenabled|vbaproject/i.test(declared)) throw new FileRefused("Files with macros are not accepted.");
    if (!declared.includes(part.type)) throw new FileRefused("The content does not match the name.");
  }
}

/** The part every such file has, and the type its table of contents gives that part. */
const officeParts: Partial<Record<FileExtension, { main: string; type: string }>> = {
  docx: { main: "word/document.xml", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml" },
  xlsx: { main: "xl/workbook.xml", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" },
  pptx: { main: "ppt/presentation.xml", type: "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml" },
};

interface Entry {
  name: string;
  method: number;
  compressed: number;
  offset: number;
}

const broken = () => new FileRefused("The file is damaged.");

/** The entries of a ZIP archive of `size` bytes, from its last bytes. */
function directory(tail: Buffer, size: number): Entry[] {
  const end = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > tail.length || end + 22 + tail.readUInt16LE(end + 20) !== tail.length) throw broken();
  const count = tail.readUInt16LE(end + 10);
  const start = tail.readUInt32LE(end + 16) - (size - tail.length);
  if (start < 0 || start > end) throw broken();
  const entries: Entry[] = [];
  let at = start;
  for (let index = 0; index < count; index += 1) {
    if (at + 46 > end || tail.readUInt32LE(at) !== 0x02014b50) throw broken();
    const nameLength = tail.readUInt16LE(at + 28);
    const next = at + 46 + nameLength + tail.readUInt16LE(at + 30) + tail.readUInt16LE(at + 32);
    if (next > end) throw broken();
    entries.push({
      name: tail.toString("utf8", at + 46, at + 46 + nameLength).replaceAll("\\", "/"),
      method: tail.readUInt16LE(at + 10),
      compressed: tail.readUInt32LE(at + 20),
      offset: tail.readUInt32LE(at + 42),
    });
    at = next;
  }
  // Every byte up to the end record is accounted for, so no entry can hide behind the count.
  if (at !== end) throw broken();
  return entries;
}

/** One small entry as text. */
async function readEntry(entry: Entry, open: () => Promise<Readable>): Promise<string> {
  if (entry.compressed > MAX_CONTENT_TYPES) throw broken();
  const local = await readRange(open, entry.offset, 30);
  if (local.length < 30 || local.readUInt32LE(0) !== 0x04034b50) throw broken();
  const from = entry.offset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
  const bytes = await readRange(open, from, entry.compressed);
  if (bytes.length !== entry.compressed) throw broken();
  if (entry.method === 0) return bytes.toString("utf8");
  if (entry.method !== 8) throw broken();
  try {
    return inflateRawSync(bytes, { maxOutputLength: MAX_CONTENT_TYPES }).toString("utf8");
  } catch {
    throw broken();
  }
}

async function readRange(open: () => Promise<Readable>, from: number, length: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let at = 0;
  for await (const chunk of (await open()) as AsyncIterable<Buffer>) {
    if (at + chunk.length > from) parts.push(chunk.subarray(Math.max(0, from - at), from + length - at));
    at += chunk.length;
    if (at >= from + length) break;
  }
  return Buffer.concat(parts);
}
