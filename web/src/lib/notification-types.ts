/**
 * In-app уведомления: общий справочник для сервера (запись, политика e-mail) и клиента (подписи в колокольчике).
 *
 * `email` — как с этим типом должна обходиться почта, когда она появится (см. src/server/notifications/email.ts):
 * `immediate` — письмо сразу, `digest` — копить и слать сводкой, `never` — только в приложении.
 */
export type NotificationEmailPolicy = "immediate" | "digest" | "never";

/** `kind` — оформление строки в колокольчике (совпадает с data-kind в globals.css). */
export type NotificationKind = "message" | "casting" | "project" | "system";

export const NOTIFICATION_TYPES = {
  "chat.message": { label: "Сообщение", kind: "message", email: "digest" },
  "application.new": { label: "Отклик", kind: "casting", email: "digest" },
  "application.status": { label: "Кастинг", kind: "casting", email: "immediate" },
  "casting.invite": { label: "Приглашение", kind: "casting", email: "immediate" },
  "project.update": { label: "Проект", kind: "project", email: "digest" },
  /** Заготовка: подписок пока нет, тип зарезервирован под них. */
  "follower.new": { label: "Подписчик", kind: "project", email: "digest" },
  system: { label: "Кадр", kind: "system", email: "never" },
} as const satisfies Record<string, { label: string; kind: NotificationKind; email: NotificationEmailPolicy }>;

export type NotificationType = keyof typeof NOTIFICATION_TYPES;

export function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(NOTIFICATION_TYPES, value);
}

/** Служебные поля уведомления: по ним клиент и почта понимают, к чему оно относится. */
export type NotificationData = {
  threadId?: string;
  applicationId?: string;
  castingSlug?: string;
  status?: string;
  /** Сколько событий схлопнуто в одну строку (сообщения одного диалога, отклики на один кастинг). */
  count?: number;
};

export type NotificationDto = {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  href: string | null;
  createdAt: number;
  readAt: number | null;
  count: number;
};

export function notificationLabel(n: Pick<NotificationDto, "type" | "count">) {
  const base = NOTIFICATION_TYPES[n.type]?.label ?? "Кадр";
  return n.count > 1 ? `${base} · ${n.count}` : base;
}
