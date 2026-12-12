import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

/** Public object storage for metadata JSON and record exports. */
export interface ObjectStore {
  put(key: string, body: Buffer | string, contentType: string, cacheControl?: string): Promise<void>;
  publicUrl(key: string): string;
}

export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  constructor(private readonly base = "https://assets.test") {}
  async put(key: string, body: Buffer | string, contentType: string) {
    this.objects.set(key, { body: Buffer.from(body), contentType });
  }
  publicUrl(key: string) {
    return `${this.base}/${key}`;
  }
}

/**
 * Files in a local folder, for a single server whose web server publishes that folder.
 * Each write goes to a temporary name first, so a reader never sees half a file.
 */
export class DiskStore implements ObjectStore {
  private readonly root: string;
  constructor(
    root: string,
    private readonly base: string,
  ) {
    this.root = resolve(root);
  }
  private pathOf(key: string) {
    const p = resolve(this.root, key);
    if (!/^[a-z0-9][a-z0-9._/-]*$/i.test(key) || key.includes("..") || !p.startsWith(this.root + sep)) {
      throw new Error(`invalid object key: ${key}`);
    }
    return p;
  }
  /** The web server sets the content type from the file extension. */
  async put(key: string, body: Buffer | string, _contentType?: string) {
    const p = this.pathOf(key);
    await mkdir(dirname(p), { recursive: true });
    const tmp = join(dirname(p), `.${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`);
    await writeFile(tmp, body);
    await rename(tmp, p);
  }
  publicUrl(key: string) {
    this.pathOf(key);
    return `${this.base.replace(/\/$/, "")}/${key}`;
  }
}

/** Cloudflare R2 through its S3-compatible endpoint. */
export class R2Store implements ObjectStore {
  private readonly s3: S3Client;
  constructor(
    opts: { accountId: string; accessKeyId: string; secretAccessKey: string },
    private readonly bucket: string,
    private readonly publicBase: string,
  ) {
    this.s3 = new S3Client({
      region: "auto",
      endpoint: `https://${opts.accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    });
  }
  async put(key: string, body: Buffer | string, contentType: string, cacheControl = "public, max-age=31536000, immutable") {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType, CacheControl: cacheControl }));
  }
  publicUrl(key: string) {
    return `${this.publicBase.replace(/\/$/, "")}/${key}`;
  }
}
