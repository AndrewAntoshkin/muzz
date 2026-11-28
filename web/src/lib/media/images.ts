import { findPublicObject, putPublicObject, readStoredObject } from "../storage";
import { ImageDecodeError, renderImageVariants, type RenderedImage } from "./process";
import { CANONICAL_FORMAT, CANONICAL_VARIANT, imageKey, imageKeys } from "./variants";

/** Загрузить весь набор и вернуть ссылку на основной вариант — её и пишем в базу. */
export async function storeImageVariants(id: string, rendered: RenderedImage): Promise<string> {
  const stored = await Promise.all(
    rendered.variants.map(async (v) => ({
      v,
      url: await putPublicObject(imageKey(id, v.variant, v.format), v.body, v.contentType),
    })),
  );
  const canonical = stored.find(({ v }) => v.variant === CANONICAL_VARIANT && v.format === CANONICAL_FORMAT);
  if (!canonical) throw new Error("Нет основного варианта изображения");
  return canonical.url;
}

/** Ссылка на основной вариант, если набор уже лежит в хранилище целиком. */
export async function findStoredImage(id: string): Promise<string | null> {
  const canonicalKey = imageKey(id, CANONICAL_VARIANT, CANONICAL_FORMAT);
  const canonical = await findPublicObject(canonicalKey);
  if (!canonical) return null;
  const rest = await Promise.all(imageKeys(id).filter((key) => key !== canonicalKey).map((key) => findPublicObject(key)));
  return rest.every(Boolean) ? canonical : null;
}

/**
 * Варианты для фото, загруженного пользователем: id набора — id файла, поэтому повторный
 * вызов ничего не пересчитывает. null — не картинка или формат, который мы не разбираем
 * (например, HEIC во вложении чата): такой файл остаётся доступен как обычное вложение.
 */
export async function ensureUploadImage(file: { id: string; storageKey: string }, maxBytes: number): Promise<string | null> {
  const existing = await findStoredImage(file.id);
  if (existing) return existing;
  const source = await readStoredObject(file.storageKey, maxBytes);
  let rendered: RenderedImage;
  try {
    rendered = await renderImageVariants(source);
  } catch (err) {
    if (err instanceof ImageDecodeError) return null;
    throw err;
  }
  return storeImageVariants(file.id, rendered);
}
