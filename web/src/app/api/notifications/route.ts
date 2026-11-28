import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { listNotifications } from "@/server/notifications/service";

export const dynamic = "force-dynamic";

/** Лента колокольчика: `?cursor=` из предыдущего ответа — следующая страница. */
export async function GET(req: Request) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) return NextResponse.json({ items: [], nextCursor: null, demo: true });
  const params = new URL(req.url).searchParams;
  const page = await listNotifications(me.id, {
    cursor: params.get("cursor"),
    limit: Number(params.get("limit")) || undefined,
  });
  return NextResponse.json(page, { headers: { "Cache-Control": "no-store" } });
}
