import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { userChannel } from "@/lib/realtime-types";
import { pusherConfig } from "@/server/realtime/config";
import { channelAuth } from "@/server/realtime/pusher";

async function readParams(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    return { socketId: String(body.socket_id ?? ""), channel: String(body.channel_name ?? "") };
  }
  const form = new URLSearchParams(await req.text());
  return { socketId: form.get("socket_id") ?? "", channel: form.get("channel_name") ?? "" };
}

/** Подпись подписки на приватный канал Pusher-совместимого провайдера. Подписать можно только свой канал. */
export async function POST(req: Request) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const cfg = pusherConfig();
  if (!cfg || me.isDemo) return NextResponse.json({ error: "Realtime недоступен" }, { status: 403 });
  const { socketId, channel } = await readParams(req);
  if (!/^\d+\.\d+$/.test(socketId)) return NextResponse.json({ error: "Неверный socket_id" }, { status: 400 });
  if (channel !== userChannel(me.id)) return NextResponse.json({ error: "Чужой канал" }, { status: 403 });
  return NextResponse.json({ auth: channelAuth(cfg, socketId, channel) }, { headers: { "Cache-Control": "no-store" } });
}
