import { archiveProject, updateProject } from "@/server/workspace/catalog";
import { readJson, respond } from "@/server/workspace/http";
import { getProjectDetail } from "@/server/workspace/lists";
import { reqSlug } from "@/server/workspace/validate";
import { requireViewer } from "@/server/workspace/viewer";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return respond(async () => getProjectDetail(await requireViewer(req), reqSlug(decodeURIComponent((await ctx.params).slug))));
}

export async function PATCH(req: Request, ctx: Ctx) {
  return respond(async () => updateProject(await requireViewer(req), decodeURIComponent((await ctx.params).slug), await readJson(req)));
}

export async function DELETE(req: Request, ctx: Ctx) {
  return respond(async () => archiveProject(await requireViewer(req), decodeURIComponent((await ctx.params).slug)));
}
