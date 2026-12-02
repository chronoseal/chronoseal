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
