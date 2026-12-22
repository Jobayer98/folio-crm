// Spike S-E (TC-FIL-005): how fast a clamd daemon scans uploads of the sizes Files allows, and whether it detects the
// EICAR test file. Run against a clamd you started yourself, for example:
//   docker run -d --name folio-spike-clamav -p 127.0.0.1:13310:3310 clamav/clamav:1.4
//   node scripts/spike-scanner.mjs 127.0.0.1 13310
// Prints one JSON line per case: size, rounds, median and worst milliseconds, and the verdict.
import { randomBytes } from "node:crypto";
import { connect } from "node:net";

const [host = "127.0.0.1", port = "13310"] = process.argv.slice(2);
const CHUNK = 64 * 1024;

/** Sends `data` with clamd's INSTREAM command and resolves with its one-line answer. */
function scan(data) {
  return new Promise((resolve, reject) => {
    const socket = connect(Number(port), host);
    let answer = "";
    socket.setTimeout(120_000, () => socket.destroy(new Error("clamd timed out")));
    socket.on("error", reject);
    socket.on("data", (chunk) => {
      answer += chunk.toString();
    });
    socket.on("end", () => resolve(answer.replace(/\0/g, "").trim()));
    socket.write("zINSTREAM\0");
    for (let offset = 0; offset < data.length; offset += CHUNK) {
      const part = data.subarray(offset, offset + CHUNK);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(part.length);
      socket.write(size);
      socket.write(part);
    }
    socket.end(Buffer.alloc(4));
  });
}

async function measure(name, data, rounds) {
  const times = [];
  let verdict = "";
  for (let i = 0; i < rounds; i += 1) {
    const start = performance.now();
    verdict = await scan(data);
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ case: name, bytes: data.length, rounds, medianMs: Math.round(times[Math.floor(rounds / 2)]), worstMs: Math.round(times.at(-1)), verdict }));
}

const eicar = Buffer.from("X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*");
await measure("eicar", eicar, 3);
for (const mib of [1, 10, 25]) await measure(`random-${mib}MiB`, randomBytes(mib * 1024 * 1024), 5);
// Text compresses and is parsed more than random bytes; a worst case for document-like uploads.
await measure("text-25MiB", Buffer.from("Quarterly figures, Folio CRM sample line. ".repeat(Math.ceil((25 * 1024 * 1024) / 42))).subarray(0, 25 * 1024 * 1024), 5);
