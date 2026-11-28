/**
 * Постер для видео прямо в браузере: кадр из выбранного файла → JPEG → обычная загрузка фото
 * (на сервере он ужимается в варианты, как любое фото). Серверу не нужен ffmpeg, а Vercel
 * его и не даёт. Если браузер не умеет декодировать файл (например, HEVC .mov в Chrome),
 * возвращаем null — видео загружается и без постера.
 */

export type VideoPoster = {
  blob: Blob;
  width: number;
  height: number;
  /** Длительность ролика в секундах, если браузер её знает. */
  duration: number | null;
};

const MAX_WIDTH = 1280;
const TIMEOUT_MS = 15_000;
/** Средняя яркость (0–255), ниже которой кадр считаем «чёрным» (затемнение в начале ролика). */
const DARK_FRAME = 18;

export async function captureVideoPoster(file: Blob): Promise<VideoPoster | null> {
  if (typeof document === "undefined") return null;
  const src = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = src;
  try {
    await waitFor(video, "loadedmetadata");
    const duration = await knownDuration(video);
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) return null;

    const scale = Math.min(1, MAX_WIDTH / width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;

    for (const at of candidateTimes(duration)) {
      await seek(video, at);
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      if (meanLuma(ctx, canvas.width, canvas.height) >= DARK_FRAME) break;
    }
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
    return blob ? { blob, width: canvas.width, height: canvas.height, duration } : null;
  } catch {
    return null;
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(src);
  }
}

/** «1:52» из секунд — в том же виде, что вводят руками в настройках шоурила. */
export function formatDuration(seconds: number | null | undefined) {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

function candidateTimes(duration: number | null) {
  if (!duration) return [0.1];
  return [Math.min(1, duration * 0.1), duration * 0.25, duration * 0.5].map((t) => Math.max(0.05, t));
}

/** Записи MediaRecorder (WebM) приходят с duration = Infinity, пока не перемотать в конец. */
async function knownDuration(video: HTMLVideoElement): Promise<number | null> {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  try {
    await seek(video, 1e7);
  } catch {
    return null;
  }
  return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
}

async function seek(video: HTMLVideoElement, time: number) {
  const done = waitFor(video, "seeked");
  video.currentTime = time;
  await done;
  if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitFor(video, "loadeddata");
}

function waitFor(video: HTMLVideoElement, event: keyof HTMLMediaElementEventMap) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => finish(new Error("timeout")), TIMEOUT_MS);
    const onEvent = () => finish();
    const onError = () => finish(new Error("video error"));
    function finish(err?: Error) {
      window.clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener("error", onError);
      if (err) reject(err);
      else resolve();
    }
    video.addEventListener(event, onEvent);
    video.addEventListener("error", onError);
  });
}

function meanLuma(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const step = Math.max(1, Math.floor(Math.min(width, height) / 32));
  const { data } = ctx.getImageData(0, 0, width, height);
  let sum = 0;
  let n = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      n += 1;
    }
  }
  return n ? sum / n : 0;
}
