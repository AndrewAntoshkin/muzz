import { respond } from "@/server/workspace/http";
import { listFeed } from "@/server/workspace/social";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?mode=following|global&limit&cursor — лента: свои посты и подписки, для неподписанных — общая. */
export async function GET(req: Request) {
  return respond(async () => listFeed(await requireViewer(req), new URL(req.url).searchParams));
}
