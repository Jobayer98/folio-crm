// Spike S-B (TC-SOP-007): how long the PDF of a quote takes and how much memory its process needs, for quotes of 50 and
// 200 lines and one with Chinese and Japanese. Runs the program the worker runs, a new process per PDF, so the times
// include its start. On the production image, with the CPU and memory of the target host and no network:
//   docker run --rm -i --read-only --network none --cpus 1 --memory 448m folio-server:<tag> \
//     node --input-type=module - < scripts/spike-pdf.mjs
// Prints one JSON line per case: lines, rounds, median and worst milliseconds, peak memory (Linux only) and PDF size.
// With a folder as its argument it also keeps each case's PDF.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const child = resolve("apps/api/dist/sales-operations/pdf/child.js");
if (!existsSync(child)) throw new Error("Build the API first, and run this from the repository root or the image's /app.");

const quote = (count, words = {}) => ({
  number: "Q-2026-0042", version: 2, workspace: "Lantern Bay Supply", company: "Atlas Freight Partners", contact: "Kwame Mensah", sentOn: "9 Dec 2026", validUntil: "8 Jan 2027", total: "$41,085.00", wide: false,
  note: "Prices exclude sales tax.", timestamp: 1_796_800_000,
  lines: Array.from({ length: count }, (_, index) => ({ name: `Cold-chain liner ${index + 1}`, sku: `CCL-${index + 1}`, description: "Pre-folded, keeps 48 hours below 8 °C.", quantity: "2,000 box", unitPrice: "$6.40", discount: "5%", total: "$12,160.00", ...words })),
});

function render(document) {
  return new Promise((done, fail) => {
    const started = performance.now();
    const running = spawn(process.execPath, ["--max-old-space-size=96", child], { stdio: ["pipe", "pipe", "inherit"] });
    let peak = 0;
    const watch = setInterval(() => {
      try {
        peak = Math.max(peak, Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${running.pid}/status`, "utf8"))?.[1] ?? 0));
      } catch {
        // Not Linux, or the process has just ended.
      }
    }, 5);
    const chunks = [];
    running.stdout.on("data", (chunk) => chunks.push(chunk));
    running.once("close", (code) => {
      clearInterval(watch);
      if (code !== 0) return fail(new Error(`The renderer ended with ${code}.`));
      done({ ms: performance.now() - started, peakMiB: Math.round(peak / 1024), pdf: Buffer.concat(chunks) });
    });
    running.stdin.end(JSON.stringify(document));
  });
}

const keep = process.argv[2];
const rounds = 10;
for (const [name, document] of [["50 lines", quote(50)], ["200 lines", quote(200)], ["50 lines, Chinese and Japanese", quote(50, { name: "冷链保温内衬", description: "折り畳み式、48時間保冷" })]]) {
  const runs = [];
  for (let index = 0; index < rounds; index += 1) runs.push(await render(document));
  if (keep) writeFileSync(resolve(keep, `${name}.pdf`), runs[0].pdf);
  const times = runs.map((run) => run.ms).sort((a, b) => a - b);
  console.log(JSON.stringify({ case: name, rounds, medianMs: Math.round(times[rounds / 2]), worstMs: Math.round(times.at(-1)), peakMiB: Math.max(...runs.map((run) => run.peakMiB)), pdfBytes: runs[0].pdf.length }));
}
