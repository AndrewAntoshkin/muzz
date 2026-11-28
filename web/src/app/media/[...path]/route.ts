import { readFile } from "node:fs/promises";
import { IMAGE_CONTENT_TYPES, parseImageKey } from "@/lib/media/variants";
import { IMMUTABLE_CACHE_CONTROL, localFilePath } from "@/lib/storage";

/**
 * Публичная раздача сжатых фото для локального драйвера (`.data/uploads/img/...`).
 * В проде те же ключи лежат в S3/Blob и отдаются бакетом/CDN напрямую, сюда запросы не идут.
 * Отдаём только ключи вида img/<id>/<variant>.<format>, остальные загрузки приватны.
 */
export async function GET(_req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const key = path.join("/");
  const parsed = parseImageKey(key);
  if (!parsed) return notFound();
  try {
    const body = await readFile(localFilePath(key));
    return new Response(new Uint8Array(body), {
      headers: {
        "Content-Type": IMAGE_CONTENT_TYPES[parsed.format],
        "Content-Length": String(body.length),
        "Cache-Control": IMMUTABLE_CACHE_CONTROL,
      },
    });
  } catch {
    return notFound();
  }
}

function notFound() {
  return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
