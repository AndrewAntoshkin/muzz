import { NextResponse } from "next/server";
import { markThreadRead, sendChatMessage } from "@/lib/accounts";
import { getSession } from "@/lib/auth";
import { limitOr429 } from "@/lib/rate-limit";
import { onChatMessage, onChatRead } from "@/server/chat/events";
import { limitChatSend } from "@/server/chat/limits";
import { defer } from "@/server/defer";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) {
    return NextResponse.json({ error: "В демо используйте локальные чаты" }, { status: 400 });
  }
  const limited = await limitChatSend(me.id);
  if (limited) return limited;
  try {
    const { id } = await ctx.params;
    const body = (await req.json()) as { text?: string; fileId?: string };
    const message = await sendChatMessage(me, id, body.text || "", body.fileId);
    defer(() => onChatMessage(me, id, message));
    return NextResponse.json({ message });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ошибка";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) return NextResponse.json({ ok: true, readAt: null });
  const limited = await limitOr429({ bucket: "chat:read", id: me.id, max: 120, windowSec: 60 });
  if (limited) return limited;
  const { id } = await ctx.params;
  const readAt = await markThreadRead(me, id);
  if (readAt) defer(() => onChatRead(me, id, readAt));
  return NextResponse.json({ ok: true, readAt: readAt?.getTime() ?? null });
}
