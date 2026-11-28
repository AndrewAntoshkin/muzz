import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { limitOr429 } from "@/lib/rate-limit";
import { countersFor, markNotificationsRead } from "@/server/notifications/service";

/**
 * Отметить прочитанными. Тело: `{ ids: string[] }` — конкретные уведомления, или `{ upTo: number }` — всё,
 * что создано не позже момента (мс), или `{ all: true }` — всё на текущий момент.
 */
export async function POST(req: Request) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) return NextResponse.json({ ok: true, ids: [] });
  const limited = await limitOr429({ bucket: "notifications:read", id: me.id, max: 60, windowSec: 60 });
  if (limited) return limited;

  const body = (await req.json().catch(() => ({}))) as { ids?: unknown; upTo?: unknown; all?: unknown };
  let target: { ids: string[] } | { upTo: number };
  if (Array.isArray(body.ids)) {
    const ids = body.ids.filter((id): id is string => typeof id === "string" && id.length <= 64);
    if (!ids.length || ids.length > 100) return NextResponse.json({ error: "Нужно от 1 до 100 id" }, { status: 400 });
    target = { ids };
  } else if (typeof body.upTo === "number" && Number.isFinite(body.upTo)) {
    target = { upTo: Math.min(body.upTo, Date.now()) };
  } else if (body.all === true) {
    target = { upTo: Date.now() };
  } else {
    return NextResponse.json({ error: "Укажите ids, upTo или all" }, { status: 400 });
  }

  const result = await markNotificationsRead(me.id, target);
  if (!result) return NextResponse.json({ ok: true, ids: [], counters: await countersFor(me.id) });
  return NextResponse.json({ ok: true, ...result });
}
