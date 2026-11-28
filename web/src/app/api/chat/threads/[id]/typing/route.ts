import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { hitLimit } from "@/lib/rate-limit";
import { onChatTyping } from "@/server/chat/events";
import { isThreadMember } from "@/server/chat/state";
import { defer } from "@/server/defer";

/** «Печатает…»: клиент шлёт не чаще раза в 3 с, пока человек набирает текст. Ничего не пишет в базу, кроме лимита. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) return new NextResponse(null, { status: 204 });
  const limit = await hitLimit({ bucket: "chat:typing", id: me.id, max: 40, windowSec: 60 });
  // Индикатор необязателен: при превышении лимита молча пропускаем.
  if (!limit.ok) return new NextResponse(null, { status: 204 });
  const { id } = await ctx.params;
  if (!(await isThreadMember(id, me.id))) return NextResponse.json({ error: "Чат не найден" }, { status: 404 });
  defer(() => onChatTyping(me, id));
  return new NextResponse(null, { status: 204 });
}
