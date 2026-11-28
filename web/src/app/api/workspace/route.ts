import { respond } from "@/server/workspace/http";
import { buildSession } from "@/server/workspace/snapshot";
import { requireViewer } from "@/server/workspace/viewer";

export const dynamic = "force-dynamic";

/** Ограниченный снимок «моего» пространства; каталог, отклики и лента — постранично в соседних маршрутах. */
export async function GET(req: Request) {
  return respond(async () => buildSession(await requireViewer(req)));
}
