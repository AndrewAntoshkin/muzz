import { createProject } from "@/server/workspace/catalog";
import { readJson, respond } from "@/server/workspace/http";
import { listProjects } from "@/server/workspace/lists";
import { requireViewer } from "@/server/workspace/viewer";

/** GET ?q&owner=me&format&status&city&platform&open=1&limit&cursor — проекты с их кастингами. */
export async function GET(req: Request) {
  return respond(async () => listProjects(await requireViewer(req), new URL(req.url).searchParams));
}

export async function POST(req: Request) {
  return respond(async () => createProject(await requireViewer(req), await readJson(req)), { status: 201 });
}
