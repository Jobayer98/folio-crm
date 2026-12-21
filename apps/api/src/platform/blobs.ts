import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, realpath, rename, rm, stat, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { Injectable, type OnModuleInit } from "@nestjs/common";
import { readBlobDir } from "@folio/config/env";

declare const brand: unique symbol;
/** A key built only by `blobKey` (BR-PLT-008): `workspaces/<workspace>/<kind>/<uuid>`. */
export type BlobKey = string & { readonly [brand]: "BlobKey" };
export type BlobKind = "export" | "attachment" | "document";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY = new RegExp(`^workspaces/(${UUID})/(export|attachment|document)/(${UUID})$`);
const UUID_ONLY = new RegExp(`^${UUID}$`);

/** The only way to name a blob. The workspace is the caller's own, from its unit of work. */
export function blobKey(workspaceId: string, kind: BlobKind, id: string = randomUUID()): BlobKey {
  const key = `workspaces/${workspaceId.toLowerCase()}/${kind}/${id.toLowerCase()}`;
  if (!KEY.test(key)) throw new BlobError("Invalid blob key.");
  return key as BlobKey;
}

/** The workspace a key belongs to, for an owner that checks it against its own. */
export function blobWorkspace(key: BlobKey): string {
  const match = KEY.exec(key);
  if (!match?.[1]) throw new BlobError("Invalid blob key.");
  return match[1];
}

export class BlobError extends Error {}
export class BlobNotFound extends BlobError {}
export class BlobTooLarge extends BlobError {}

/**
 * Where large files live (B3). The owner keeps the metadata: it inserts a PENDING row, calls `put` outside the
 * transaction, then marks the row READY, and sweeps PENDING rows older than a day with their blobs.
 */
export abstract class BlobStore {
  abstract put(key: BlobKey, body: Readable, options: { contentType: string; maxBytes: number }): Promise<{ bytes: number; sha256: string }>;
  /** Throws `BlobNotFound`. */
  abstract getStream(key: BlobKey): Promise<Readable>;
  /** Idempotent. */
  abstract delete(key: BlobKey): Promise<void>;
  /** Erasure only: removes every blob of the workspace and returns how many. */
  abstract deletePrefix(workspaceId: string): Promise<number>;
  /** Erasure verification: how many blobs of the workspace remain. */
  abstract countPrefix(workspaceId: string): Promise<number>;
}

const repository = resolve(fileURLToPath(new URL("../../../../", import.meta.url)));

/**
 * The local-disk adapter. Writes go to a temporary file beside the target, are fsynced and renamed, so a reader never
 * sees half a file; past `maxBytes` the write stops and the file is removed. Every path is resolved and must stay under
 * the root, symbolic links are refused, and files are created with mode 0600. Without `BLOB_DIR` outside production,
 * every call fails.
 */
@Injectable()
export class LocalBlobStore extends BlobStore implements OnModuleInit {
  private readonly configured = readBlobDir(process.env);
  private root?: string;

  async onModuleInit() {
    if (!this.configured) return;
    const dir = resolve(this.configured);
    const info = await stat(dir).catch(() => undefined);
    if (!info?.isDirectory()) throw new Error("BLOB_DIR must be an existing directory");
    const real = await realpath(dir);
    const inside = relative(repository, real);
    if (!inside.startsWith("..") && !isAbsolute(inside)) throw new Error("BLOB_DIR must be outside the repository");
    const probe = join(real, `.probe-${randomUUID()}`);
    await open(probe, "wx", 0o600).then((file) => file.close()).catch(() => {
      throw new Error("BLOB_DIR must be writable");
    });
    await unlink(probe);
    this.root = real;
  }

  async put(key: BlobKey, body: Readable, { maxBytes }: { contentType: string; maxBytes: number }) {
    const target = this.pathOf(key);
    const dir = target.slice(0, target.lastIndexOf(sep));
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await this.assertNoLinks(dir);
    const temporary = `${target}.tmp-${randomUUID()}`;
    const file = await open(temporary, "wx", 0o600);
    const hash = createHash("sha256");
    let bytes = 0;
    try {
      for await (const chunk of body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
        bytes += buffer.length;
        if (bytes > maxBytes) throw new BlobTooLarge("The file is larger than allowed.");
        hash.update(buffer);
        await file.write(buffer);
      }
      await file.sync();
      await file.close();
      await rename(temporary, target);
    } catch (error) {
      body.destroy();
      await file.close().catch(() => {});
      await unlink(temporary).catch(() => {});
      throw error;
    }
    return { bytes, sha256: hash.digest("hex") };
  }

  async getStream(key: BlobKey): Promise<Readable> {
    const target = this.pathOf(key);
    const info = await lstat(target).catch(() => undefined);
    if (!info?.isFile()) throw new BlobNotFound("No such blob.");
    await this.assertNoLinks(target.slice(0, target.lastIndexOf(sep)));
    // O_NOFOLLOW where the platform has it: a link swapped in after the check is not followed.
    const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => {
      throw new BlobNotFound("No such blob.");
    });
    return handle.createReadStream();
  }

  async delete(key: BlobKey) {
    await rm(this.pathOf(key), { force: true });
  }

  async deletePrefix(workspaceId: string) {
    const dir = this.workspaceDir(workspaceId);
    const count = await this.countFiles(dir);
    await rm(dir, { recursive: true, force: true });
    return count;
  }

  async countPrefix(workspaceId: string) {
    return this.countFiles(this.workspaceDir(workspaceId));
  }

  private base(): string {
    if (!this.root) throw new BlobError("No blob store is configured (BLOB_DIR).");
    return this.root;
  }

  /** The file for a key, only under the root (BR-PLT-008). */
  private pathOf(key: BlobKey): string {
    if (!KEY.test(key)) throw new BlobError("Invalid blob key.");
    return this.inside(join(this.base(), ...key.split("/")));
  }

  private workspaceDir(workspaceId: string) {
    if (!UUID_ONLY.test(workspaceId)) throw new BlobError("Invalid workspace.");
    return this.inside(join(this.base(), "workspaces", workspaceId));
  }

  private inside(path: string) {
    const root = this.base();
    const full = resolve(path);
    if (!full.startsWith(`${root}${sep}`)) throw new BlobError("Blob path outside the store.");
    return full;
  }

  /** Refuses a directory that resolves elsewhere, for example through a linked folder. */
  private async assertNoLinks(dir: string) {
    if ((await realpath(dir)) !== dir) throw new BlobError("Blob path outside the store.");
  }

  private async countFiles(dir: string): Promise<number> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    let count = 0;
    for (const entry of entries) {
      if (entry.isDirectory()) count += await this.countFiles(join(dir, entry.name));
      else count += 1;
    }
    return count;
  }
}
