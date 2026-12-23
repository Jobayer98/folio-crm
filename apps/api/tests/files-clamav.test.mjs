import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { ClamAvScanner, ScanFailed } from "../dist/files/scanner.js";
import { office } from "./file-samples.mjs";
import { startStack } from "./stack.mjs";

// The harmless test string every scanner knows, in two halves so that a scanner on this computer leaves this file alone.
const eicar = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join("");
const MIB = 1024 * 1024;

// TC-FIL-002 against the real ClamAV, AC-FIL-004: the stand-in used elsewhere answers as this one does. It also keeps
// the measurement of TC-FIL-005 repeatable: the largest file Folio takes by default is checked in seconds.
test("TC-FIL-002 the ClamAV adapter against ClamAV", async (t) => {
  await startStack(t, "folio_files_clamav_test", { scanner: true, migrate: false });
  t.after(() => {
    for (const name of ["CLAMAV_HOST", "CLAMAV_PORT"]) delete process.env[name];
  });
  const scanner = new ClamAvScanner();
  const scan = (...chunks) => scanner.scan(Readable.from(chunks));
  assert.equal(scanner.available, true);
  assert.deepEqual(await scan(Buffer.from("Dear Amara,\nthe offer is attached.\n")), { clean: true });
  const infected = await scan(Buffer.from(eicar));
  assert.equal(infected.clean, false);
  assert.match(infected.threat, /eicar/i);
  assert.equal((await scan(...Array.from(eicar, (character) => Buffer.from(character)))).clean, false, "in pieces of one byte");
  assert.equal((await scan(office("docx", { extra: [["word/media/note.txt", eicar]] }))).clean, false, "inside an Office file");

  const crowded = office("docx", { extra: [...Array.from({ length: 11_000 }, (_, i) => [`word/part${i}.txt`, `n${i}`]), ["word/media/note.txt", eicar]] });

  const large = Array.from({ length: 25 }, () => randomBytes(MIB));
  const started = Date.now();
  assert.deepEqual(await scan(...large), { clean: true });
  const took = Date.now() - started;
  t.diagnostic(`25 MiB checked in ${took} ms`);
  assert.ok(took < 60_000);
  // More parts than ClamAV opens: what lies behind them was not read.
  await assert.rejects(scan(crowded), ScanFailed, "a packed file it does not read to its end");
  // More than ClamAV accepts: no verdict, which is never a clean file.
  await assert.rejects(scan(...Array.from({ length: 101 }, () => large[0])), ScanFailed);

  process.env.CLAMAV_PORT = "1";
  await assert.rejects(new ClamAvScanner().scan(Readable.from([Buffer.from("x")])), "nobody listens there");
});
