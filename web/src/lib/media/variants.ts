/**
 * Схема хранения сжатых фото. Общая для сервера, скриптов и браузера: без node-импортов.
 *
 *   img/<id>/<variant>.<format>      например img/3f2a…/card.webp
 *
 * В базу пишется одна ссылка — на `card.webp`. Остальные размеры и форматы выводятся из неё
 * заменой хвоста, поэтому таблицы с фото (people, person_photos, card.showreel) не меняются.
 * `id` — либо хэш содержимого (перенос каталога), либо id файла из `files` (загрузки).
 */

export const IMAGE_VARIANTS = [
  { name: "thumb", width: 320 },
  { name: "card", width: 640 },
  { name: "full", width: 1280 },
] as const;

export type ImageVariant = (typeof IMAGE_VARIANTS)[number]["name"];

export const IMAGE_FORMATS = ["avif", "webp"] as const;

export type ImageFormat = (typeof IMAGE_FORMATS)[number];

export const CANONICAL_VARIANT: ImageVariant = "card";
export const CANONICAL_FORMAT: ImageFormat = "webp";

export const IMAGE_CONTENT_TYPES: Record<ImageFormat, string> = {
  avif: "image/avif",
  webp: "image/webp",
};

const ID = "[A-Za-z0-9_-]{6,80}";
const VARIANT = "thumb|card|full";
const FORMAT = "avif|webp";
const KEY_RE = new RegExp(`^img/(${ID})/(${VARIANT})\\.(${FORMAT})$`);
const URL_RE = new RegExp(`^(.*)/img/(${ID})/(${VARIANT})\\.(${FORMAT})$`);

export type ParsedImageUrl = {
  /** Всё до `/img/…`: адрес бакета, CDN или `/media` у локального драйвера. */
  base: string;
  id: string;
  variant: ImageVariant;
  format: ImageFormat;
};

export function imageKey(id: string, variant: ImageVariant, format: ImageFormat) {
  return `img/${id}/${variant}.${format}`;
}

export function parseImageKey(key: string): Omit<ParsedImageUrl, "base"> | null {
  const m = KEY_RE.exec(key);
  if (!m) return null;
  return { id: m[1], variant: m[2] as ImageVariant, format: m[3] as ImageFormat };
}

export function parseImageUrl(url: string | null | undefined): ParsedImageUrl | null {
  if (!url) return null;
  const m = URL_RE.exec(url);
  if (!m) return null;
  return { base: m[1], id: m[2], variant: m[3] as ImageVariant, format: m[4] as ImageFormat };
}

export function isStoredImageUrl(url: string | null | undefined) {
  return parseImageUrl(url) !== null;
}

/** Все ключи одного фото: по ним проверяем, что набор загружен целиком. */
export function imageKeys(id: string) {
  return IMAGE_VARIANTS.flatMap((v) => IMAGE_FORMATS.map((format) => imageKey(id, v.name, format)));
}

export function imageUrlFor(base: string, id: string, variant: ImageVariant = CANONICAL_VARIANT, format: ImageFormat = CANONICAL_FORMAT) {
  return `${base}/${imageKey(id, variant, format)}`;
}

/** Ссылка на нужный размер. Чужие ссылки (ещё не перенесённые) возвращаются как есть. */
export function imageVariantUrl(url: string, variant: ImageVariant, format: ImageFormat = CANONICAL_FORMAT) {
  const parsed = parseImageUrl(url);
  return parsed ? imageUrlFor(parsed.base, parsed.id, variant, format) : url;
}

export type ImageSources = {
  src: string;
  webp: string;
  avif: string;
};

/** srcset для `<picture>`; null — если ссылка не из нашего хранилища. */
export function imageSources(url: string, variant: ImageVariant = CANONICAL_VARIANT): ImageSources | null {
  const parsed = parseImageUrl(url);
  if (!parsed) return null;
  const set = (format: ImageFormat) =>
    IMAGE_VARIANTS.map((v) => `${imageUrlFor(parsed.base, parsed.id, v.name, format)} ${v.width}w`).join(", ");
  return {
    src: imageUrlFor(parsed.base, parsed.id, variant, "webp"),
    webp: set("webp"),
    avif: set("avif"),
  };
}
