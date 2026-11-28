import { hitLimit } from "@/lib/rate-limit";
import { HttpError, readJson, respond } from "@/server/workspace/http";
import { followStatus, setFollow, targetFromParams } from "@/server/workspace/social";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?kind=person|agency&id — подписан ли зритель и сколько подписчиков. */
export async function GET(req: Request) {
  return respond(async () => {
    const viewer = await requireViewer(req);
    const { kind, id } = targetFromParams(new URL(req.url).searchParams);
    return followStatus(viewer, kind, id);
  });
}

/** PUT { kind, id, on } — подписаться или отписаться. */
export async function PUT(req: Request) {
  return respond(async () => {
    const viewer = await requireViewer(req);
    const limit = await hitLimit({ bucket: "follow", id: viewer.userId, max: 120, windowSec: 600 });
    if (!limit.ok) {
      throw new HttpError(429, "Слишком много подписок подряд. Подождите немного.", { retryAfter: limit.retryAfter });
    }
    return setFollow(viewer, await readJson(req));
  });
}
