import { and, asc, inArray, isNull, lte } from "drizzle-orm";
import { db, schema } from "@/db";
import { NOTIFICATION_TYPES, type NotificationDto } from "@/lib/notification-types";

const { notifications } = schema;

/**
 * Точка подключения почты к уведомлениям. Здесь письма НЕ отправляются: адреса пользователей и абстракцию отправки
 * добавляет отдельная ветка. Чтобы включить почту, достаточно вернуть реализацию из `loadMailer()`, например:
 *
 *   return (await import("@/server/email/notification-mailer")).notificationMailer;
 *
 * Политика по типам — поле `email` в NOTIFICATION_TYPES (src/lib/notification-types.ts):
 * - `immediate` — `notificationCreated` вызывается сразу после записи уведомления;
 * - `digest` — уведомление ждёт сводки: крон берёт `pendingEmailNotifications()` и после отправки
 *   отмечает `markNotificationsEmailed()` (прочитанные в приложении в сводку не попадают);
 * - `never` — только в приложении.
 */
export interface NotificationMailer {
  /** Не должен бросать: ошибка почты не должна ломать действие пользователя. */
  notificationCreated(input: {
    userId: string;
    notification: NotificationDto;
    /** Уведомление схлопнулось с непрочитанным той же группы (например, ещё одно сообщение в диалоге). */
    collapsed: boolean;
  }): Promise<void>;
}

async function loadMailer(): Promise<NotificationMailer | null> {
  return null;
}

let override: NotificationMailer | null | undefined;

/** Подменить реализацию (тесты, ручная регистрация при старте). `null` — выключить почту. */
export function setNotificationMailer(mailer: NotificationMailer | null) {
  override = mailer;
}

export async function notifyByEmail(userId: string, notification: NotificationDto, collapsed: boolean) {
  if (NOTIFICATION_TYPES[notification.type].email !== "immediate") return;
  try {
    const mailer = override === undefined ? await loadMailer() : override;
    await mailer?.notificationCreated({ userId, notification, collapsed });
  } catch (err) {
    console.error("[notifications] email hook failed", err);
  }
}

/** Непрочитанные и ещё не отправленные письмом уведомления «сводочных» типов, созданные не позже `olderThan`. */
export async function pendingEmailNotifications({ olderThan, limit = 500 }: { olderThan: Date; limit?: number }) {
  const digestTypes = Object.entries(NOTIFICATION_TYPES)
    .filter(([, meta]) => meta.email === "digest")
    .map(([type]) => type);
  return db
    .select()
    .from(notifications)
    .where(
      and(
        isNull(notifications.readAt),
        isNull(notifications.emailedAt),
        inArray(notifications.type, digestTypes as (typeof notifications.$inferSelect)["type"][]),
        lte(notifications.createdAt, olderThan),
      ),
    )
    .orderBy(asc(notifications.userId), asc(notifications.createdAt))
    .limit(limit);
}

export async function markNotificationsEmailed(ids: string[]) {
  if (!ids.length) return;
  await db.update(notifications).set({ emailedAt: new Date() }).where(inArray(notifications.id, ids));
}
