import { upload } from "@vercel/blob/client";
import { kindFromMime, parseFileKind, type FileKind } from "@/lib/file-kinds";
import { captureVideoPoster } from "@/lib/media/video-poster";

export type UploadedFile = {
  id: string;
  url: string;
  filename: string;
  mime: string;
  bytes: number;
  kind: FileKind;
  /** Для фото: сжатый вариант (card.webp). В профиль и каталог пишем его, а не оригинал. */
  imageUrl?: string;
  /** Для видео с `{ poster: true }`: постер (тоже набор вариантов) и длительность ролика. */
  posterUrl?: string;
  durationSec?: number;
};

function putWithProgress(url: string, file: File, headers: Record<string, string>, onProgress?: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    for (const [key, value] of Object.entries(headers)) {
      xhr.setRequestHeader(key, value);
    }
    xhr.withCredentials = url.startsWith("/") || url.startsWith(window.location.origin);
    xhr.upload.onprogress = (event) => {
      if (!onProgress || !event.lengthComputable) return;
      onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
        return;
      }
      reject(new Error(xhr.responseText || "Не удалось загрузить файл"));
    };
    xhr.onerror = () => reject(new Error("Сеть оборвалась во время загрузки"));
    xhr.send(file);
  });
}

/**
 * `variants` — для фото, которые публикуются (профиль, каталог): сервер вернёт `imageUrl`.
 * `poster` — для видео: кадр из ролика загружается отдельным фото и приходит как `posterUrl`.
 */
export async function uploadUserFile(
  file: File,
  kind?: FileKind,
  onProgress?: (pct: number) => void,
  options?: { variants?: boolean; poster?: boolean },
): Promise<UploadedFile> {
  const resolved = kind || parseFileKind(kindFromMime(file.type, file.name));
  const isVideo = file.type.startsWith("video/") || /\.(mp4|m4v|mov|webm)$/i.test(file.name);
  const posterTask = options?.poster && isVideo ? captureVideoPoster(file) : null;
  const uploaded = await uploadOne(file, resolved, onProgress, options?.variants);
  const poster = await posterTask;
  if (!poster) return uploaded;
  const withDuration = { ...uploaded, durationSec: poster.duration ?? undefined };
  try {
    const name = `${file.name.replace(/\.[^.]+$/, "") || "video"}-poster.jpg`;
    const image = await uploadOne(new File([poster.blob], name, { type: "image/jpeg" }), "photo", undefined, true);
    return image.imageUrl ? { ...withDuration, posterUrl: image.imageUrl } : withDuration;
  } catch {
    return withDuration;
  }
}

async function uploadOne(
  file: File,
  resolved: FileKind,
  onProgress?: (pct: number) => void,
  variants?: boolean,
): Promise<UploadedFile> {
  const signRes = await fetch("/api/files/sign", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name,
      mime: file.type || "application/octet-stream",
      bytes: file.size,
      kind: resolved,
    }),
  });
  const sign = (await signRes.json()) as {
    error?: string;
    id?: string;
    driver?: string;
    storageKey?: string;
    uploadUrl?: string;
    headers?: Record<string, string>;
  };
  if (!signRes.ok || !sign.id || !sign.uploadUrl) {
    throw new Error(sign.error || "Не удалось начать загрузку");
  }
  const fileId = sign.id;
  const uploadUrl = sign.uploadUrl;
  const storageKey = sign.storageKey || file.name;
  onProgress?.(1);
  let blobUrl = "";
  let blobPath = "";
  if (sign.driver === "blob") {
    const useMultipart = file.size > 4.5 * 1024 * 1024;
    const send = (multipart: boolean) =>
      upload(storageKey, file, {
        access: "public",
        handleUploadUrl: uploadUrl,
        clientPayload: JSON.stringify({ fileId }),
        contentType: file.type || "application/octet-stream",
        multipart,
        onUploadProgress: ({ percentage }) => onProgress?.(Math.min(99, Math.round(percentage))),
      });
    const blob = useMultipart
      ? await send(true).catch(() => send(false))
      : await send(false).catch(() => send(true));
    blobUrl = blob.url;
    blobPath = blob.pathname;
    onProgress?.(100);
  } else {
    await putWithProgress(uploadUrl, file, sign.headers || {}, onProgress);
  }
  const doneRes = await fetch(`/api/files/${fileId}/complete`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: blobUrl || undefined, storageKey: blobPath || undefined, variants: variants || undefined }),
  });
  const done = (await doneRes.json()) as { error?: string; file?: UploadedFile };
  if (!doneRes.ok || !done.file) throw new Error(done.error || "Не удалось сохранить файл");
  return done.file;
}
