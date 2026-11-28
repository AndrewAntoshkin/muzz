import type { ImgHTMLAttributes } from "react";
import { imageSources, type ImageVariant } from "@/lib/media/variants";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "srcSet" | "sizes"> & {
  src: string;
  /** Ширина картинки в вёрстке (атрибут sizes): по ней браузер выбирает thumb/card/full. */
  sizes: string;
  /** Запасной размер для `src` — браузеры без srcset почти вымерли, но письма и превью их ещё любят. */
  variant?: ImageVariant;
};

/**
 * Фото из нашего хранилища: AVIF, если браузер умеет, иначе WebP, нужного размера.
 * Ссылки, ещё не перенесённые в хранилище, отдаются как есть. `<picture>` без своего блока
 * (display: contents), поэтому стили вида `.card img` продолжают работать.
 */
export function MediaImage({ src, sizes, variant = "card", alt = "", ...img }: Props) {
  const sources = imageSources(src, variant);
  return (
    <picture style={{ display: "contents" }}>
      {sources ? <source type="image/avif" srcSet={sources.avif} sizes={sizes} /> : null}
      <img
        src={sources?.src ?? src}
        srcSet={sources?.webp}
        sizes={sources ? sizes : undefined}
        alt={alt}
        {...img}
      />
    </picture>
  );
}
