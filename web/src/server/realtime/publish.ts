import type { RealtimeEvent } from "@/lib/realtime-types";
import { pusherConfig, realtimeTransport } from "./config";
import { PG_MAX_PAYLOAD_BYTES, pgPayload, pgPublish } from "./postgres";
import { PUSHER_MAX_EVENT_BYTES, pusherPublish } from "./pusher";

export type Outgoing = { userIds: string[]; event: RealtimeEvent };
/** Событие, уже сериализованное под лимит транспорта. */
export type Delivery = { userIds: string[]; data: string };

const bytes = (s: string) => Buffer.byteLength(s, "utf8");

/**
 * Сообщение длиннее лимита транспорта уходит урезанным с `partial: true` — клиент дочитает диалог по API.
 * Остальные события маленькие по построению (уведомления обрезаются при записи).
 */
export function fitEvent(event: RealtimeEvent, maxBytes: number): string {
  const full = JSON.stringify(event);
  if (bytes(full) <= maxBytes || event.type !== "chat.message") return full;
  const { notification, ...rest } = event;
  const preview = { ...rest, partial: true as const, message: { ...rest.message, text: rest.message.text.slice(0, 200) } };
  const withNotification = JSON.stringify({ ...preview, notification });
  if (bytes(withNotification) <= maxBytes) return withNotification;
  return JSON.stringify(preview);
}

/**
 * Доставить события получателям. Никогда не бросает: realtime — ускоритель, правда лежит в базе,
 * и клиент сверяется с ней после переподключения или опросом.
 */
export async function publish(items: Outgoing[]) {
  const list = items.filter((item) => item.userIds.length > 0);
  if (!list.length) return;
  const transport = realtimeTransport();
  try {
    if (transport === "pusher") {
      const cfg = pusherConfig()!;
      await pusherPublish(
        cfg,
        list.map(({ userIds, event }) => ({ userIds, data: fitEvent(event, PUSHER_MAX_EVENT_BYTES) })),
      );
    } else if (transport === "sse") {
      await pgPublish(
        list.map(({ userIds, event }) => ({
          userIds,
          data: fitEvent(event, PG_MAX_PAYLOAD_BYTES - bytes(pgPayload(userIds, ""))),
        })),
      );
    }
    // poll: публиковать некуда, клиенты сами заметят изменения по отпечаткам.
  } catch (err) {
    console.error("[realtime] publish failed", err);
  }
}
