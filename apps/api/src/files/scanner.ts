import { once } from "node:events";
import { connect } from "node:net";
import type { Readable } from "node:stream";
import { readScannerAddress } from "@folio/config/env";
import { Injectable } from "@nestjs/common";

/** What a scan found. `threat` is the scanner's own name for it. */
export type ScanResult = { clean: true } | { clean: false; threat: string };

/** The malware scanner every uploaded or received file goes through (BR-FIL-004). */
export abstract class MalwareScanner {
  /** Whether this server has a scanner. Without one no file is accepted. */
  abstract readonly available: boolean;
  /** Reads `body` to its end. Throws when the scanner gave no verdict; that is never a clean file. */
  abstract scan(body: Readable): Promise<ScanResult>;
}

export class ScanFailed extends Error {
  readonly code = "SCAN_FAILED";
}

const CONNECT_MS = 5_000;
const SILENCE_MS = 120_000;
const CHUNK = 64 * 1024;
const MAX_ANSWER = 4096;

/** ClamAV's daemon over TCP. The bytes go to it in pieces (`INSTREAM`), so it needs no access to the store. */
@Injectable()
export class ClamAvScanner extends MalwareScanner {
  private readonly address = readScannerAddress(process.env);

  get available() {
    return this.address !== null;
  }

  async scan(body: Readable): Promise<ScanResult> {
    if (!this.address) {
      body.destroy();
      throw new ScanFailed("No malware scanner is configured (CLAMAV_HOST).");
    }
    const socket = connect({ ...this.address, noDelay: true });
    let answer = "";
    const answered = new Promise<string>((resolve, reject) => {
      socket.setTimeout(CONNECT_MS, () => socket.destroy(new ScanFailed("The scanner did not answer in time.")));
      socket.once("connect", () => socket.setTimeout(SILENCE_MS));
      socket.on("data", (chunk: Buffer) => {
        answer += chunk.toString("utf8");
        if (answer.length > MAX_ANSWER) socket.destroy(new ScanFailed("The scanner's answer is too long."));
      });
      socket.once("error", reject);
      socket.once("close", () => resolve(answer.replaceAll("\0", "").trim()));
    });
    // Awaited below; until then a refused connection must not count as unhandled.
    answered.catch(() => {});
    try {
      await this.send(socket, body);
      return verdict(await answered);
    } finally {
      body.destroy();
      socket.destroy();
    }
  }

  private async send(socket: ReturnType<typeof connect>, body: Readable) {
    // Once the scanner has closed its side nothing more is worth sending: its answer says why.
    const write = async (bytes: Buffer) => {
      if (!socket.writable) return false;
      if (!socket.write(bytes)) await Promise.race([once(socket, "drain"), once(socket, "close")]).catch(() => {});
      return socket.writable;
    };
    if (!(await write(Buffer.from("zINSTREAM\0")))) return;
    for await (const chunk of body as AsyncIterable<Buffer>) {
      for (let at = 0; at < chunk.length; at += CHUNK) {
        const part = chunk.subarray(at, at + CHUNK);
        const length = Buffer.alloc(4);
        length.writeUInt32BE(part.length);
        if (!(await write(Buffer.concat([length, part])))) return;
      }
    }
    if (socket.writable) socket.end(Buffer.alloc(4));
  }
}

/**
 * Reads clamd's one-line answer. Only the exact word for a clean stream counts as clean. A file beyond what the scanner
 * reads to its end, as with deeply packed archives, was not checked: that is no verdict either.
 */
export function verdict(answer: string): ScanResult {
  if (answer === "stream: OK") return { clean: true };
  const threat = /^stream: (.+) FOUND$/.exec(answer)?.[1];
  if (threat?.startsWith("Heuristics.Limits.Exceeded")) throw new ScanFailed("The file is too large or too deeply packed to be scanned.");
  if (threat) return { clean: false, threat: threat.slice(0, 200) };
  throw new ScanFailed(answer ? "The scanner refused the file." : "The scanner closed the connection without an answer.");
}
