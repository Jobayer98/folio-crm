import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Injectable } from "@nestjs/common";
import type { PdfDocument } from "./document.js";

/** No quote comes near this; past it something is wrong. */
const MAX_BYTES = 20 * 1024 * 1024;
const failed = (code: string) => Object.assign(new Error(code), { code });

/**
 * Turns a document into a PDF, one at a time and each in a process of its own (BR-SOP-007): its memory is returned at
 * once, a crash or an endless layout ends only that process, and it gets none of this process's settings or secrets.
 */
@Injectable()
export class PdfRenderer {
  /** The program that renders and how long it may take. Tests replace them. */
  entry = fileURLToPath(new URL("./child.js", import.meta.url));
  timeoutMs = 30_000;
  private last: Promise<unknown> = Promise.resolve();

  /** Throws with the code `PDF_FAILED` or `PDF_TIMEOUT`. */
  render(document: PdfDocument): Promise<Buffer> {
    const result = this.last.then(() => this.run(document));
    this.last = result.catch(() => {});
    return result;
  }

  private run(document: PdfDocument): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--max-old-space-size=96", this.entry], {
        // Windows can't load a native module without its system folder.
        env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      let size = 0;
      let reason = "PDF_FAILED";
      const timer = setTimeout(() => {
        reason = "PDF_TIMEOUT";
        child.kill("SIGKILL");
      }, this.timeoutMs);
      child.once("error", () => {
        clearTimeout(timer);
        reject(failed(reason));
      });
      child.stdout.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BYTES) child.kill("SIGKILL");
        else chunks.push(chunk);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        const pdf = Buffer.concat(chunks);
        if (code === 0 && pdf.subarray(0, 5).toString("latin1") === "%PDF-") resolve(pdf);
        else reject(failed(reason));
      });
      // The child may end before it has read everything; how it ended says enough.
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify(document));
    });
  }
}
