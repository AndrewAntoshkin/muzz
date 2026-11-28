import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import type { RealtimeState } from "@/lib/realtime-types";
import { clientConfig } from "@/server/realtime/config";
import { parseSince, realtimeSnapshot } from "@/server/realtime/state";

export const dynamic = "force-dynamic";

/** Как подключаться к realtime и что изменилось с `since`. Его же раз в 15–60 с опрашивает деградированный режим. */
export async function GET(req: Request) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo) return NextResponse.json({ demo: true }, { headers: { "Cache-Control": "no-store" } });
  const since = parseSince(new URL(req.url).searchParams.get("since"));
  const snapshot = await realtimeSnapshot(me.id, since);
  const body: RealtimeState = { userId: me.id, config: clientConfig(me.id), ...snapshot };
  return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
}
