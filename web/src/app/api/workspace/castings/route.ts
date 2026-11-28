import { createCasting } from "@/server/workspace/catalog";
import { readJson, respond } from "@/server/workspace/http";
import { listCastings } from "@/server/workspace/lists";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?q&owner=me&project&role&city&urgent=1&open=1&limit&cursor — каталог кастингов, от новых к старым. */
export async function GET(req: Request) {
  return respond(async () => listCastings(await requireViewer(req), new URL(req.url).searchParams));
}

export async function POST(req: Request) {
  return respond(async () => createCasting(await requireViewer(req), await readJson(req)), { status: 201 });
}
