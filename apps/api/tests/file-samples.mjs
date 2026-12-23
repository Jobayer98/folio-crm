import { once } from "node:events";
import { createServer } from "node:net";
import { crc32, deflateRawSync } from "node:zlib";

/** A ZIP archive of `[name, text]` entries. `stored` leaves them uncompressed. */
export function zip(entries, { stored = false } = {}) {
  const parts = [];
  const directory = [];
  let offset = 0;
  for (const [name, text] of entries) {
    const raw = Buffer.from(text);
    const data = stored ? raw : deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    parts.push(local, nameBytes, data);
    directory.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, central, end]);
}

const officeTypes = {
  docx: ["word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"],
  xlsx: ["xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"],
  pptx: ["ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"],
};

/** The smallest Office file of a kind. `type` replaces its declared content type, `extra` adds entries. */
export function office(kind, { type, extra = [], stored } = {}) {
  const [main, declared] = officeTypes[kind];
  const types = `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/${main}" ContentType="${type ?? declared}"/></Types>`;
  return zip([["[Content_Types].xml", types], [main, "<x/>"], ...extra], { stored });
}

export const samples = {
  pdf: Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n"),
  png: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]),
  jpg: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24)]),
  gif: Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(12)]),
  webp: Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(8)]),
  txt: Buffer.from("Délai: 30 jours\r\n\tSigné par Amara\n"),
  csv: Buffer.from("name,amount\nHarbour,1200\n"),
};

/**
 * A stand-in for ClamAV's daemon that speaks its protocol over TCP. `scanner.mode` decides the answer: "scan" finds any
 * content with the word MALWARE, "refuse" answers with an error, "silent" closes without one and "hold" keeps the
 * answer back until `scanner.release()`.
 */
export async function fakeScanner() {
  const scanner = { mode: "scan", scans: 0, held: [] };
  const server = createServer((socket) => {
    let input = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (chunk) => {
      input = Buffer.concat([input, chunk]);
      const greeting = "zINSTREAM\0".length;
      if (input.length < greeting) return;
      const content = [];
      for (let at = greeting; at + 4 <= input.length; ) {
        const length = input.readUInt32BE(at);
        if (length === 0) {
          scanner.scans += 1;
          const answer = () => socket.end(Buffer.concat(content).includes("MALWARE") ? "stream: Folio.Test.Sample FOUND\0" : "stream: OK\0");
          if (scanner.mode === "hold") scanner.held.push(answer);
          else if (scanner.mode === "refuse") socket.end("INSTREAM size limit exceeded. ERROR\0");
          else if (scanner.mode === "silent") socket.end();
          else answer();
          return;
        }
        if (at + 4 + length > input.length) return;
        content.push(input.subarray(at + 4, at + 4 + length));
        at += 4 + length;
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return Object.assign(scanner, {
    port: server.address().port,
    release() {
      scanner.mode = "scan";
      for (const answer of scanner.held.splice(0)) answer();
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  });
}
