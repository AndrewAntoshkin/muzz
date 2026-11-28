import { createHash } from "node:crypto";
import sharp, { type AvifOptions, type Metadata, type WebpOptions } from "sharp";
import { IMAGE_CONTENT_TYPES, IMAGE_FORMATS, IMAGE_VARIANTS, type ImageFormat, type ImageVariant } from "./variants";

/**
 * Меняется вместе с параметрами кодирования: от него зависит id фото из каталога, а значит и ключи.
 * Объекты кэшируются навсегда, поэтому новые настройки обязаны давать новые адреса.
 */
const PIPELINE_VERSION = "kadr-img-v1";

/** Защита от «пиксельных бомб»: 80 Мп хватает любой камере, с которой снимают портфолио. */
const MAX_INPUT_PIXELS = 80_000_000;

/** Только растровые форматы: SVG/PDF librsvg/poppler рендерить на сервере не даём. */
const RASTER_INPUTS = new Set(["jpeg", "png", "webp", "gif", "avif", "heif", "tiff"]);

const AVIF: AvifOptions = { quality: 55, effort: 3 };
const WEBP: WebpOptions = { quality: 80, effort: 4 };

export class ImageDecodeError extends Error {}

export type RenderedVariant = {
  variant: ImageVariant;
  format: ImageFormat;
  width: number;
  height: number;
  contentType: string;
  body: Buffer;
};

export type RenderedImage = {
  /** Размеры исходника с учётом EXIF-поворота. */
  width: number;
  height: number;
  sourceFormat: string;
  variants: RenderedVariant[];
};

/** Идентификатор фото по содержимому: одинаковые файлы из разных источников сжимаются один раз. */
export function contentImageId(source: Buffer) {
  return createHash("sha256").update(PIPELINE_VERSION).update("\0").update(source).digest("hex").slice(0, 32);
}

/**
 * Готовит thumb/card/full в AVIF и WebP. Метаданные (EXIF, GPS, ICC) не переносятся,
 * цвет приводится к sRGB. `lenient` — для уже опубликованных картинок из каталога:
 * не отбрасываем слегка битые JPEG, которые браузеры и так показывают.
 */
export async function renderImageVariants(source: Buffer, opts: { lenient?: boolean } = {}): Promise<RenderedImage> {
  const input = () =>
    sharp(source, {
      autoOrient: true,
      failOn: opts.lenient ? "error" : "warning",
      limitInputPixels: MAX_INPUT_PIXELS,
    });

  let meta: Metadata;
  try {
    meta = await input().metadata();
  } catch (err) {
    throw new ImageDecodeError(err instanceof Error ? err.message : "не удалось прочитать изображение");
  }
  if (!meta.format || !RASTER_INPUTS.has(meta.format)) {
    throw new ImageDecodeError(`неподдерживаемый формат: ${meta.format ?? "неизвестен"}`);
  }
  const width = meta.autoOrient?.width ?? meta.width;
  const height = meta.autoOrient?.height ?? meta.height;
  if (!width || !height) throw new ImageDecodeError("нет размеров изображения");

  const variants: RenderedVariant[] = [];
  let previous: { width: number; height: number; outputs: RenderedVariant[] } | null = null;
  try {
    for (const spec of IMAGE_VARIANTS) {
      const target = fitInside(width, height, spec.width, spec.width * 2);
      // Исходник меньше следующего размера: картинка та же, повторно не кодируем.
      if (previous && previous.width === target.width && previous.height === target.height) {
        variants.push(...previous.outputs.map((out) => ({ ...out, variant: spec.name })));
        continue;
      }
      const outputs = await Promise.all(
        IMAGE_FORMATS.map(async (format): Promise<RenderedVariant> => {
          const pipeline = input().resize({ width: target.width, height: target.height, fit: "fill" });
          const encoded = format === "avif" ? pipeline.avif(AVIF) : pipeline.webp(WEBP);
          const { data, info } = await encoded.toBuffer({ resolveWithObject: true });
          return {
            variant: spec.name,
            format,
            width: info.width,
            height: info.height,
            contentType: IMAGE_CONTENT_TYPES[format],
            body: data,
          };
        }),
      );
      variants.push(...outputs);
      previous = { ...target, outputs };
    }
  } catch (err) {
    throw new ImageDecodeError(err instanceof Error ? err.message : "не удалось сжать изображение");
  }

  return { width, height, sourceFormat: meta.format, variants };
}

/** Вписать в рамку без увеличения, сохранив пропорции. */
function fitInside(width: number, height: number, maxWidth: number, maxHeight: number) {
  const scale = Math.min(1, maxWidth / width, maxHeight / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
