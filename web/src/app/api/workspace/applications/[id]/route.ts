import { setApplicationStatus, withdrawApplication } from "@/server/workspace/applications";
import { readJson, respond } from "@/server/workspace/http";
import { getApplicationDetail } from "@/server/workspace/lists";
import { reqId } from "@/server/workspace/validate";
import { requireViewer } from "@/server/workspace/viewer";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return respond(async () => getApplicationDetail(await requireViewer(req), reqId((await ctx.params).id)));
}

export async function PATCH(req: Request, ctx: Ctx) {
  return respond(async () => setApplicationStatus(await requireViewer(req), (await ctx.params).id, await readJson(req)));
}

export async function DELETE(req: Request, ctx: Ctx) {
  return respond(async () => withdrawApplication(await requireViewer(req), (await ctx.params).id));
}
