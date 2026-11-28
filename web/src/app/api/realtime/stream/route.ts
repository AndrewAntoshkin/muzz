import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { limitOr429 } from "@/lib/rate-limit";
import { realtimeTransport } from "@/server/realtime/config";
import { pgHub } from "@/server/realtime/postgres";
import { parseSince, realtimeSnapshot } from "@/server/realtime/state";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** Потолок Vercel Hobby для Fluid compute. Поток закрывается сам чуть раньше, клиент сразу переподключается. */
export const maxDuration = 300;

const PING_MS = 20_000;

function streamTtlMs() {
  const seconds = Number(process.env.REALTIME_SSE_TTL_SECONDS);
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : maxDuration - 20) * 1000;
}

/**
 * Server-Sent Events: личный поток событий пользователя. Между инстансами события ходят через Postgres LISTEN/NOTIFY,
 * поэтому поток может обслуживать любой инстанс — нужен только Node и прямое подключение к базе.
 *
 * События: `hello` (счётчики и что изменилось с `since`), `rt` (RealtimeEvent), `ping` (серверное время, раз в 20 с),
 * `resync` (события могли потеряться — перечитать), `bye` (сервер закрывает поток — переподключиться без паузы).
 */
export async function GET(req: Request) {
  const me = await getSession();
  if (!me) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (me.isDemo || realtimeTransport() !== "sse") {
    return NextResponse.json({ error: "Поток недоступен" }, { status: 404 });
  }
  const limited = await limitOr429({ bucket: "rt:stream", id: me.id, max: 60, windowSec: 300 });
  if (limited) return limited;

  const encoder = new TextEncoder();
  const backlog: Uint8Array[] = [];
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let ping: ReturnType<typeof setInterval> | undefined;
  let ttl: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: (() => void) | undefined;

  const write = (event: string, data: unknown) => {
    if (closed) return;
    const chunk = encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (!controller) {
      backlog.push(chunk);
      return;
    }
    try {
      controller.enqueue(chunk);
    } catch {
      close();
    }
  };

  function close() {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    clearTimeout(ttl);
    unsubscribe?.();
    try {
      controller?.close();
    } catch {
      /* уже закрыт клиентом */
    }
  }

  try {
    // Сначала подписка, потом снимок: событие, случившееся между ними, придёт и в поток, и в снимок — это не страшно,
    // обработчики на клиенте идемпотентны. Обратный порядок терял бы его.
    unsubscribe = await pgHub().subscribe(me.id, {
      onEvent: (event) => write("rt", event),
      onResync: () => write("resync", { chat: true, notifications: true }),
      onReset: () => {
        write("bye", { reason: "reset" });
        close();
      },
    });
  } catch (err) {
    console.error("[realtime] LISTEN failed", err);
    return NextResponse.json({ error: "Realtime временно недоступен" }, { status: 503 });
  }

  const since = parseSince(new URL(req.url).searchParams.get("since"));
  req.signal.addEventListener("abort", close);

  const stream = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      c.enqueue(encoder.encode(`retry: 5000\n: ok\n\n`));
      for (const chunk of backlog.splice(0)) c.enqueue(chunk);
      realtimeSnapshot(me.id, since).then(
        (hello) => write("hello", hello),
        (err) => {
          console.error("[realtime] snapshot failed", err);
          write("bye", { reason: "error" });
          close();
        },
      );
      ping = setInterval(() => write("ping", { now: Date.now() }), PING_MS);
      ttl = setTimeout(() => {
        write("bye", { reason: "ttl" });
        close();
      }, streamTtlMs());
    },
    cancel() {
      close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform: встроенное сжатие Next и прокси не должны буферизовать поток.
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
