import type { ApiMessage } from "./chat-types";
import type { NotificationDto } from "./notification-types";

/** Непрочитанное: диалоги с новыми сообщениями и уведомления в колокольчике. */
export type Counters = {
  chat: number;
  notifications: number;
  /** Когда сервер посчитал (мс): более старые счётчики, пришедшие позже, клиент игнорирует. */
  at: number;
};

/** Что менялось на сервере после момента `since`: клиент перечитывает только эти данные. */
export type Changed = { chat: boolean; notifications: boolean };

export type RealtimeMessage = Omit<ApiMessage, "mine">;

/**
 * Всё, что сервер доставляет в реальном времени. События адресные: каждое уходит только в личный канал получателя.
 * Обработчики на клиенте идемпотентны — повтор события (переподключение, две вкладки) ничего не ломает.
 */
export type RealtimeEvent =
  | {
      type: "chat.message";
      threadId: string;
      message: RealtimeMessage;
      /** Текст не влез в лимит транспорта: клиент перечитывает диалог сам. */
      partial?: true;
      /** Уведомление получателя о сообщении (схлопнутое по диалогу). */
      notification?: NotificationDto;
      counters?: Counters;
    }
  | { type: "chat.read"; threadId: string; userId: string; readAt: number; counters?: Counters }
  | { type: "chat.typing"; threadId: string; userId: string }
  | { type: "notification.created"; notification: NotificationDto; counters: Counters }
  | {
      type: "notification.read";
      /** Прочитаны конкретные уведомления… */
      ids?: string[];
      /** …или все, созданные не позже этого момента (мс). */
      upTo?: number;
      readAt: number;
      counters: Counters;
    };

export type RealtimeTransport = "pusher" | "sse" | "poll";

export type RealtimeClientConfig =
  | { transport: "sse"; url: string }
  | {
      transport: "pusher";
      key: string;
      wsHost: string;
      wsPort: number;
      tls: boolean;
      channel: string;
      authEndpoint: string;
    }
  | { transport: "poll" };

/**
 * Ответ GET /api/realtime (и первое событие SSE-потока): как подключаться, счётчики, серверное время
 * и — если клиент передал `since` — что изменилось с тех пор. Этот же запрос опрашивает деградированный режим.
 */
export type RealtimeState = {
  userId: string;
  config: RealtimeClientConfig;
  counters: Counters;
  now: number;
  changed?: Changed;
};

/** Первое событие SSE-потока: соединение живое, всё, что случится дальше, придёт событиями. */
export type RealtimeHello = { now: number; counters: Counters; changed?: Changed };

/** Личный канал пользователя. Префикс `private-` — Pusher-совместимые серверы требуют для него подпись. */
export function userChannel(userId: string) {
  return `private-user-${userId}`;
}

/** Имя события в Pusher-совместимом транспорте. */
export const PUSHER_EVENT = "rt";
