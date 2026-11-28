import { createWriteStream } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { head, put } from "@vercel/blob";
import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketCorsCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type StorageDriver = "blob" | "s3" | "local";

export function blobConfigured() {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

function s3Endpoint() {
  if (process.env.S3_ENDPOINT) return process.env.S3_ENDPOINT.replace(/\/$/, "");
  if (process.env.R2_ACCOUNT_ID) return `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
  return "";
}

function s3AccessKey() {
  return process.env.S3_ACCESS_KEY_ID || process.env.R2_ACCESS_KEY_ID || "";
}

function s3Secret() {
  return process.env.S3_SECRET_ACCESS_KEY || process.env.R2_SECRET_ACCESS_KEY || "";
}

export function s3Bucket() {
  return process.env.S3_BUCKET || process.env.R2_BUCKET || "kadr-files";
}

function s3PublicBase() {
  return (process.env.S3_PUBLIC_BASE_URL || process.env.R2_PUBLIC_BASE_URL || "").replace(/\/$/, "");
}

export function s3Configured() {
  return Boolean(s3Endpoint() && s3AccessKey() && s3Secret() && s3Bucket() && s3PublicBase());
}

export function storageDriver(): StorageDriver | null {
  if (blobConfigured()) return "blob";
  if (s3Configured()) return "s3";
  if (process.env.NODE_ENV !== "production") return "local";
  return null;
}

export function storageConfigured() {
  return storageDriver() !== null;
}

export function s3Client() {
  const endpoint = s3Endpoint();
  const pathStyle = endpoint.includes("localhost") || endpoint.includes("127.0.0.1") || process.env.S3_FORCE_PATH_STYLE === "1";
  return new S3Client({
    region: process.env.S3_REGION || (endpoint.includes("r2.cloudflarestorage.com") ? "auto" : "us-east-1"),
    endpoint: endpoint || undefined,
    forcePathStyle: pathStyle,
    credentials: {
      accessKeyId: s3AccessKey(),
      secretAccessKey: s3Secret(),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}

export function localUploadDir() {
  return join(process.cwd(), ".data", "uploads");
}

export function localFilePath(storageKey: string) {
  return join(localUploadDir(), storageKey);
}

export function publicUrlFor(storageKey: string, fileId: string) {
  if (storageDriver() === "s3") return `${s3PublicBase()}/${storageKey}`;
  return `/api/files/${fileId}/content`;
}

/**
 * Принимаем от клиента URL готового файла, только если он указывает ровно на
 * объект этого файла в нашем хранилище (иначе можно подсунуть чужую ссылку).
 */
export function trustedObjectUrl(url: string | undefined, storageKey: string) {
  if (!url) return "";
  try {
    const driver = storageDriver();
    if (driver === "s3") {
      return url === `${s3PublicBase()}/${storageKey}` ? url : "";
    }
    if (driver === "blob") {
      const u = new URL(url);
      const path = decodeURIComponent(u.pathname).replace(/^\//, "");
      const ok = u.protocol === "https:" && u.hostname.endsWith(".blob.vercel-storage.com" ) && path === storageKey;
      return ok ? url : "";
    }
  } catch {
    /* fallthrough */
  }
  return "";
}

export function isRemoteFileUrl(url: string) {
  return url.startsWith("https://") || url.startsWith("http://");
}

export async function putBlobObject(storageKey: string, body: Buffer, mime: string) {
  return put(storageKey, body, {
    access: "public",
    contentType: mime,
    addRandomSuffix: false,
    allowOverwrite: true,
    multipart: body.length > 4.5 * 1024 * 1024,
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
}

export async function ensureS3Bucket() {
  if (!s3Configured()) throw new Error("S3 is not configured");
  const client = s3Client();
  const Bucket = s3Bucket();
  try {
    await client.send(new HeadBucketCommand({ Bucket }));
  } catch {
    await client.send(new CreateBucketCommand({ Bucket }));
  }
  try {
    await client.send(
      new PutBucketCorsCommand({
        Bucket,
        CORSConfiguration: {
          CORSRules: [
            {
              AllowedHeaders: ["*"],
              AllowedMethods: ["GET", "PUT", "HEAD"],
              AllowedOrigins: [
                "http://localhost:3000",
                "http://localhost:3001",
                "http://127.0.0.1:3000",
                "http://127.0.0.1:3001",
              ],
              ExposeHeaders: ["ETag", "Accept-Ranges", "Content-Length"],
              MaxAgeSeconds: 3600,
            },
          ],
        },
      }),
    );
  } catch (err) {
    // MinIO не реализует CORS на уровне бакета (и по умолчанию пускает любой Origin).
    if ((err as { name?: string }).name !== "NotImplemented") throw err;
  }
  await client.send(
    new PutBucketPolicyCommand({
      Bucket,
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "PublicRead",
            Effect: "Allow",
            Principal: "*",
            Action: ["s3:GetObject"],
            Resource: [`arn:aws:s3:::${Bucket}/*`],
          },
        ],
      }),
    }),
  );
}

export async function putObjectBuffer(storageKey: string, body: Buffer, mime: string) {
  await s3Client().send(
    new PutObjectCommand({
      Bucket: s3Bucket(),
      Key: storageKey,
      Body: body,
      ContentType: mime,
    }),
  );
}

export async function createUploadTarget(input: {
  storageKey: string;
  fileId: string;
  mime: string;
}): Promise<{ uploadUrl: string; headers: Record<string, string> }> {
  const driver = storageDriver();
  if (!driver) throw new Error("STORAGE_UNAVAILABLE");

  if (driver === "blob") {
    return { uploadUrl: "/api/files/blob", headers: {} };
  }

  if (driver === "s3") {
    const url = await getSignedUrl(
      s3Client(),
      new PutObjectCommand({
        Bucket: s3Bucket(),
        Key: input.storageKey,
        ContentType: input.mime,
      }),
      { expiresIn: 60 * 30 },
    );
    return { uploadUrl: url, headers: { "Content-Type": input.mime } };
  }

  return {
    uploadUrl: `/api/files/${input.fileId}/upload`,
    headers: { "Content-Type": input.mime },
  };
}

export async function writeLocalUpload(storageKey: string, body: ReadableStream<Uint8Array> | null) {
  if (!body) throw new Error("Пустое тело");
  const dest = localFilePath(storageKey);
  await mkdir(dirname(dest), { recursive: true });
  await pipeline(Readable.fromWeb(body as never), createWriteStream(dest));
}

export async function assertObjectReady(storageKey: string) {
  const driver = storageDriver();
  if (driver === "blob") {
    throw new Error("Файл не загружен");
  }
  if (driver === "s3") {
    await s3Client().send(
      new HeadObjectCommand({
        Bucket: s3Bucket(),
        Key: storageKey,
      }),
    );
    return;
  }
  const info = await stat(localFilePath(storageKey));
  if (!info.isFile() || info.size <= 0) throw new Error("Файл не загружен");
}

export async function readLocalFile(storageKey: string) {
  const path = localFilePath(storageKey);
  const info = await stat(path);
  return { path, size: info.size };
}

/**
 * Публичные неизменяемые объекты (сжатые варианты фото). Новое содержимое всегда получает
 * новый ключ, поэтому браузер и CDN держат объект год без перепроверки.
 */
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const IMMUTABLE_MAX_AGE_SEC = 31_536_000;

/** Локальный драйвер раздаёт публичные объекты через app/media/[...path]/route.ts. */
export const LOCAL_PUBLIC_PREFIX = "/media";

/** База публичных ссылок. У Blob адрес стора известен только из ответа put/head. */
export function publicObjectBase(): string | null {
  const driver = storageDriver();
  if (driver === "s3") return s3PublicBase();
  if (driver === "local") return LOCAL_PUBLIC_PREFIX;
  return null;
}

export async function putPublicObject(storageKey: string, body: Buffer, contentType: string): Promise<string> {
  const driver = storageDriver();
  if (driver === "blob") {
    const blob = await put(storageKey, body, {
      access: "public",
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: IMMUTABLE_MAX_AGE_SEC,
      token: process.env.BLOB_READ_WRITE_TOKEN,
    });
    return blob.url;
  }
  if (driver === "s3") {
    await s3Client().send(
      new PutObjectCommand({
        Bucket: s3Bucket(),
        Key: storageKey,
        Body: body,
        ContentType: contentType,
        CacheControl: IMMUTABLE_CACHE_CONTROL,
      }),
    );
    return `${s3PublicBase()}/${storageKey}`;
  }
  if (driver === "local") {
    const dest = localFilePath(storageKey);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, body);
    return `${LOCAL_PUBLIC_PREFIX}/${storageKey}`;
  }
  throw new Error("STORAGE_UNAVAILABLE");
}

function isNotFound(err: unknown) {
  const e = err as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } } | null;
  return (
    e?.name === "NotFound" ||
    e?.name === "NoSuchKey" ||
    e?.name === "BlobNotFoundError" ||
    e?.code === "ENOENT" ||
    e?.$metadata?.httpStatusCode === 404
  );
}

/** Ссылка на уже загруженный публичный объект или null, если его нет. */
export async function findPublicObject(storageKey: string): Promise<string | null> {
  const driver = storageDriver();
  try {
    if (driver === "blob") {
      return (await head(storageKey, { token: process.env.BLOB_READ_WRITE_TOKEN })).url;
    }
    if (driver === "s3") {
      await s3Client().send(new HeadObjectCommand({ Bucket: s3Bucket(), Key: storageKey }));
      return `${s3PublicBase()}/${storageKey}`;
    }
    if (driver === "local") {
      const info = await stat(localFilePath(storageKey));
      return info.isFile() ? `${LOCAL_PUBLIC_PREFIX}/${storageKey}` : null;
    }
  } catch (err) {
    if (isNotFound(err)) return null;
    throw err;
  }
  return null;
}

export class ObjectTooLargeError extends Error {
  constructor() {
    super("Файл больше заявленного");
  }
}

/**
 * Байты уже загруженного объекта для обработки на сервере. Размер проверяем до чтения:
 * presigned PUT не ограничивает объём, заявленный при подписи.
 */
export async function readStoredObject(storageKey: string, maxBytes: number): Promise<Buffer> {
  const driver = storageDriver();
  if (driver === "s3") {
    const res = await s3Client().send(new GetObjectCommand({ Bucket: s3Bucket(), Key: storageKey }));
    if (!res.Body) throw new Error("Файл не загружен");
    if ((res.ContentLength ?? 0) > maxBytes) {
      (res.Body as unknown as Readable).destroy?.();
      throw new ObjectTooLargeError();
    }
    return Buffer.from(await res.Body.transformToByteArray());
  }
  if (driver === "blob") {
    const meta = await head(storageKey, { token: process.env.BLOB_READ_WRITE_TOKEN });
    if (meta.size > maxBytes) throw new ObjectTooLargeError();
    const res = await fetch(meta.url);
    if (!res.ok) throw new Error(`Файл не загружен (${res.status})`);
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > maxBytes) throw new ObjectTooLargeError();
    return body;
  }
  const path = localFilePath(storageKey);
  const info = await stat(path);
  if (info.size > maxBytes) throw new ObjectTooLargeError();
  return readFile(path);
}
