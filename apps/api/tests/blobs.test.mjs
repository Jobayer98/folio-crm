import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BlobError, BlobNotFound, BlobTooLarge, LocalBlobStore, blobKey, blobWorkspace } from "../dist/platform/blobs.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

async function storeAt(dir) {
  const saved = process.env.BLOB_DIR;
  process.env.BLOB_DIR = dir;
  try {
    const store = new LocalBlobStore();
    await store.onModuleInit();
    return store;
  } finally {
    if (saved === undefined) delete process.env.BLOB_DIR;
    else process.env.BLOB_DIR = saved;
  }
}

/** Every file under a directory, relative, sorted. */
function files(dir, prefix = "") {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  ).sort();
}

test("TC-PLT-015 the local blob store", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "folio-blobs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = await storeAt(root);
  const ws = randomUUID();
  const other = randomUUID();

  await t.test("put, read back, hash and delete", async () => {
    const key = blobKey(ws, "export");
    assert.match(key, new RegExp(`^workspaces/${ws}/export/[0-9a-f-]{36}$`));
    assert.equal(blobWorkspace(key), ws);
    const body = "name,email\nAda,ada@example.test\n";
    const result = await store.put(key, Readable.from([body.slice(0, 10), body.slice(10)]), { contentType: "text/csv", maxBytes: 1024 });
    assert.deepEqual(result, { bytes: body.length, sha256: createHash("sha256").update(body).digest("hex") });
    assert.equal(await text(await store.getStream(key)), body);
    if (process.platform !== "win32") assert.equal(statSync(join(root, key)).mode & 0o777, 0o600);
    assert.deepEqual(files(join(root, "workspaces", ws)), [key.split("/").slice(2).join("/")], "no temporary file left");
    await store.delete(key);
    await store.delete(key); // idempotent
    await assert.rejects(store.getStream(key), BlobNotFound);
  });

  await t.test("AC-PLT-039 a write past its cap leaves no file", async () => {
    const key = blobKey(ws, "attachment");
    const chunks = Array.from({ length: 20 }, () => Buffer.alloc(100, 1));
    await assert.rejects(store.put(key, Readable.from(chunks), { contentType: "application/octet-stream", maxBytes: 1000 }), BlobTooLarge);
    await assert.rejects(store.getStream(key), BlobNotFound);
    assert.deepEqual(files(join(root, "workspaces", ws, "attachment")), []);
  });

  await t.test("a failing source leaves no file", async () => {
    const key = blobKey(ws, "document");
    const broken = new Readable({
      read() {
        this.push(Buffer.from("partial"));
        this.destroy(new Error("client went away"));
      },
    });
    await assert.rejects(store.put(key, broken, { contentType: "text/plain", maxBytes: 1000 }), /went away/);
    assert.deepEqual(files(join(root, "workspaces", ws, "document")), []);
  });

  await t.test("AC-PLT-039 no key or path leaves workspaces/<id>/", async () => {
    for (const [workspace, kind, id] of [
      ["../../etc", "export", randomUUID()],
      [ws, "export", "../../../passwd"],
      [ws, "secrets", randomUUID()],
      [`${ws}/..`, "export", randomUUID()],
      ["not-a-uuid", "export", randomUUID()],
      [ws, "export", `${randomUUID()}/x`],
    ]) {
      assert.throws(() => blobKey(workspace, kind, id), BlobError, `${workspace} ${kind} ${id}`);
    }
    // A string that did not come from blobKey is refused by every operation.
    for (const forged of [`workspaces/${ws}/export/../../${other}/export/${randomUUID()}`, `../${randomUUID()}`, `workspaces/${ws}/export/${randomUUID()}/../x`]) {
      await assert.rejects(store.put(forged, Readable.from(["x"]), { contentType: "text/plain", maxBytes: 10 }), BlobError);
      await assert.rejects(store.getStream(forged), BlobError);
      await assert.rejects(store.delete(forged), BlobError);
    }
    await assert.rejects(store.deletePrefix("../.."), BlobError);
    await assert.rejects(store.countPrefix(`${ws}/../..`), BlobError);
  });

  await t.test("a linked folder is refused", { skip: process.platform === "win32" && "symbolic links need privileges on Windows" }, async () => {
    const outside = mkdtempSync(join(tmpdir(), "folio-outside-"));
    t.after(() => rmSync(outside, { recursive: true, force: true }));
    const linked = randomUUID();
    mkdirSync(join(root, "workspaces", linked), { recursive: true });
    symlinkSync(outside, join(root, "workspaces", linked, "export"));
    await assert.rejects(store.put(blobKey(linked, "export"), Readable.from(["x"]), { contentType: "text/plain", maxBytes: 10 }), BlobError);
    assert.deepEqual(readdirSync(outside), []);
  });

  await t.test("AC-PLT-040 erasure removes the workspace's prefix, verified by count, and nothing else", async () => {
    for (const kind of ["export", "attachment", "document"]) {
      await store.put(blobKey(ws, kind), Readable.from(["a"]), { contentType: "text/plain", maxBytes: 10 });
    }
    const kept = blobKey(other, "attachment");
    await store.put(kept, Readable.from(["keep"]), { contentType: "text/plain", maxBytes: 10 });
    assert.equal(await store.countPrefix(ws), 3);
    assert.equal(await store.deletePrefix(ws), 3);
    assert.equal(await store.countPrefix(ws), 0);
    assert.equal(existsSync(join(root, "workspaces", ws)), false);
    assert.equal(await text(await store.getStream(kept)), "keep");
    assert.equal(await store.deletePrefix(ws), 0, "repeatable");
  });
});

test("TC-PLT-015 BLOB_DIR is checked at start-up", async (t) => {
  await assert.rejects(storeAt(join(tmpdir(), `missing-${randomUUID()}`)), /existing directory/);
  await assert.rejects(storeAt(repo), /outside the repository/);
  await assert.rejects(storeAt(join(repo, "apps")), /outside the repository/);
  assert.throws(() => {
    process.env.BLOB_DIR = "relative/blobs";
    try {
      new LocalBlobStore();
    } finally {
      delete process.env.BLOB_DIR;
    }
  }, /absolute/);
  const saved = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  });
  assert.throws(() => new LocalBlobStore(), /required in production/);
  process.env.NODE_ENV = "test";
  const none = new LocalBlobStore();
  await none.onModuleInit();
  await assert.rejects(none.getStream(blobKey(randomUUID(), "export")), /No blob store is configured/);
});
