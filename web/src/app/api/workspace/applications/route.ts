import { applyToCasting, inviteActor, proposeActor } from "@/server/workspace/applications";
import { badRequest, readJson, respond } from "@/server/workspace/http";
import { listApplications } from "@/server/workspace/lists";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?casting&status&source&limit&cursor — «мои отклики» по роли зрителя, от новых к старым. */
export async function GET(req: Request) {
  return respond(async () => listApplications(await requireViewer(req), new URL(req.url).searchParams));
}

/** POST { mode: "apply" | "propose" | "invite", ... } — три способа попасть в список откликов кастинга. */
export async function POST(req: Request) {
  return respond(async () => {
    const viewer = await requireViewer(req);
    const body = await readJson(req);
    switch (body.mode) {
      case "apply":
        return applyToCasting(viewer, body);
      case "propose":
        return proposeActor(viewer, body);
      case "invite":
        return inviteActor(viewer, body);
      default:
        throw badRequest("Неизвестный тип отклика");
    }
  });
}
