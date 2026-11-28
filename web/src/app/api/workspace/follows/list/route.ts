import { respond } from "@/server/workspace/http";
import { listFollowing } from "@/server/workspace/social";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?limit&cursor — на кого подписан зритель, свежие сверху. */
export async function GET(req: Request) {
  return respond(async () => listFollowing(await requireViewer(req), new URL(req.url).searchParams));
}
