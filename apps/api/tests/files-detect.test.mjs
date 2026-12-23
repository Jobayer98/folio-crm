import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { cleanFileName, deleteFileQuery, fileExtension, renameFileInput } from "@folio/contracts/files";
import { ContentCheck, FileRefused } from "../dist/files/detect.js";
import { ScanFailed, verdict } from "../dist/files/scanner.js";
import { office, samples, zip } from "./file-samples.mjs";

/** The type `bytes` are found to be under this name's ending, fed in pieces of `size`. */
async function detect(extension, bytes, size = 7) {
  const check = new ContentCheck(extension);
  const pieces = [];
  for (let at = 0; at < bytes.length; at += size) pieces.push(bytes.subarray(at, at + size));
  const passed = [];
  for await (const chunk of check.watch(Readable.from(pieces))) passed.push(chunk);
  assert.deepEqual(Buffer.concat(passed), bytes, "the content passes unchanged");
  return check.type(async () => Readable.from(pieces));
}
const refuses = async (extension, bytes, message, label = message) => {
  for (const size of [1, 1024, 1 << 22]) {
    if (size === 1 && bytes.length > 4096) continue;
    await assert.rejects(detect(extension, bytes, size), (error) => error instanceof FileRefused && error.message.includes(message), `${label} in pieces of ${size}`);
  }
};

// TC-FIL-001 Unit, AC-FIL-001.
test("TC-FIL-001 every allowed type is found from its content", async () => {
  const types = {
    pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", txt: "text/plain", csv: "text/csv",
  };
  for (const [extension, type] of Object.entries(types)) {
    for (const size of [1, 7, 1 << 20]) assert.equal(await detect(extension, samples[extension] ?? samples.jpg, size), type, extension);
  }
  for (const kind of ["docx", "xlsx", "pptx"]) {
    for (const stored of [true, false]) assert.match(await detect(kind, office(kind, { stored }), 5), /^application\/vnd\.openxmlformats-officedocument\./);
  }
  // More than the check holds in memory: the directory is still found at the end.
  const filler = Buffer.alloc(3 * 1024 * 1024, 65).toString();
  assert.match(await detect("docx", office("docx", { stored: true, extra: [["word/media/a.bin", filler]] }), 65536), /wordprocessingml/);
  assert.equal(await detect("txt", Buffer.alloc(5000, 97), 1000), "text/plain", "text longer than its first kilobyte");
});

test("TC-FIL-001 content that is not what the name says is refused", async () => {
  await refuses("pdf", samples.png, "does not match");
  await refuses("png", samples.jpg, "does not match");
  await refuses("pdf", samples.txt, "does not match");
  await refuses("txt", samples.pdf, "does not match", "a PDF named .txt");
  await refuses("txt", office("docx"), "does not match", "a ZIP named .txt");
  await refuses("docx", samples.pdf, "does not match");
  await refuses("docx", office("xlsx"), "does not match", "a workbook named .docx");
  await refuses("docx", zip([["readme.txt", "hello"]]), "does not match", "any other ZIP");
  await refuses("pdf", Buffer.from("MZ\x90\0\x03\0\0\0", "latin1"), "does not match", "a Windows program");
  await refuses("txt", Buffer.from("MZ\x90\0\x03\0\0\0", "latin1"), "not text", "a Windows program named .txt");
  await refuses("txt", Buffer.from("\x7fELF\x02\x01\x01", "latin1"), "not text", "a Linux program named .txt");
  await refuses("csv", Buffer.concat([Buffer.alloc(3000, 97), Buffer.from([0]), Buffer.alloc(10, 97)]), "not text", "a zero byte far into the file");
  await refuses("txt", Buffer.alloc(0), "empty");
});

test("TC-FIL-001 web pages and drawings are refused under any name", async () => {
  for (const page of ["<!DOCTYPE html><p>hi", "<html><script>alert(1)</script>", "  \n<svg xmlns='http://www.w3.org/2000/svg'/>", "\ufeff<?xml version='1.0'?><svg/>", "<SCRIPT>alert(1)</SCRIPT>"]) {
    await refuses("txt", Buffer.from(page), "Web pages", page);
    await refuses("csv", Buffer.from(page), "Web pages", page);
  }
  assert.equal(await detect("txt", Buffer.from("a < b and <html> later")), "text/plain", "text that mentions a tag");
  for (const name of ["a.html", "a.svg", "a.exe", "a.docm", "a.xlsm", "a.pptm", "a.zip", "a", ".pdf", "a.pdf.exe", "a.constructor"]) assert.equal(fileExtension(name), null, name);
});

test("TC-FIL-001 Office files with macros are refused", async () => {
  await refuses("docx", office("docx", { extra: [["word/vbaProject.bin", "x"]] }), "macros");
  await refuses("docx", office("docx", { extra: [["word\\VBAPROJECT.BIN", "x"]] }), "macros", "another spelling");
  await refuses("xlsx", office("xlsx", { extra: [["xl/macrosheets/sheet1.xml", "x"]] }), "macros", "a macro sheet");
  await refuses("docx", office("docx", { type: "application/vnd.ms-word.document.macroEnabled.main+xml" }), "macros", "a macro document renamed");
  await refuses("docx", office("docx", { type: "application/vnd.ms-word.document.macro&#69;nabled.main+xml" }), "damaged", "a type spelled with references");
  await refuses("docx", office("docx", { extra: [["[content_types].xml", "<Types/>"]] }), "does not match", "two tables of contents");
});

test("TC-FIL-001 damaged archives are refused", async () => {
  const good = office("docx");
  await refuses("docx", good.subarray(0, good.length - 30), "damaged", "cut off");
  await refuses("docx", Buffer.concat([good, Buffer.from("tail")]), "damaged", "bytes after the end");
  const fewer = Buffer.from(good);
  fewer.writeUInt16LE(1, good.length - 12);
  await refuses("docx", fewer, "damaged", "an entry hidden behind the count");
  const outside = Buffer.from(good);
  outside.writeUInt32LE(0xfffffff0, good.length - 6);
  await refuses("docx", outside, "damaged", "a directory outside the file");
  const bomb = office("docx", { type: `x${"a".repeat(3 * 1024 * 1024)}` });
  await refuses("docx", bomb, "damaged", "a table of contents that unpacks to too much");
});

test("TC-FIL-001 file names are cleaned", () => {
  const cases = {
    "../../etc/passwd.txt": "passwd.txt",
    "C:\\Users\\amara\\Offer.pdf": "Offer.pdf",
    "a\0b\r\n.pdf": "ab.pdf",
    "invoice\u202efdp.exe": "invoicefdp.exe",
    "  two   spaces .txt ": "two spaces .txt",
    "Ange\u0301bot 見積.pdf": "Angébot 見積.pdf",
    "folder/": "",
  };
  for (const [raw, clean] of Object.entries(cases)) assert.equal(cleanFileName(raw), clean, JSON.stringify(raw));
  const rename = (name) => renameFileInput.safeParse({ expectedVersion: 1, name }).success;
  assert.deepEqual([rename("a".repeat(200)), rename("a".repeat(201)), rename("  "), rename("/"), rename(undefined)], [true, false, false, false, false]);
  assert.equal(renameFileInput.safeParse({ expectedVersion: 1, name: "a.pdf", extra: 1 }).success, false);
  const version = (expectedVersion) => deleteFileQuery.safeParse({ expectedVersion }).success;
  assert.deepEqual([version("1"), version("0"), version("1.5"), version("2147483648"), version(undefined)], [true, false, false, false, false]);
});

test("TC-FIL-001 only the scanner's exact word counts as clean", () => {
  assert.deepEqual(verdict("stream: OK"), { clean: true });
  assert.deepEqual(verdict("stream: Eicar-Signature FOUND"), { clean: false, threat: "Eicar-Signature" });
  assert.throws(() => verdict("stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND"), ScanFailed, "not checked to its end");
  assert.equal(verdict(`stream: ${"x".repeat(500)} FOUND`).threat.length, 200);
  for (const answer of ["", "OK", "stream: OK ERROR", "INSTREAM size limit exceeded. ERROR", "stream: ok", "stream: OK\nstream: Bad FOUND"]) {
    assert.throws(() => verdict(answer), ScanFailed, answer);
  }
});
