import { sql } from "drizzle-orm";
import { index, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { NotificationData, NotificationType } from "../lib/notification-types";

/**
 * In-app уведомления (колокольчик). Внешние ключи на users (cascade / set null) — в миграции 0008.
 *
 * `group_key` схлопывает поток однотипных событий в одну непрочитанную строку: сообщения одного диалога,
 * смены статуса одного отклика. Уникальность действует только среди непрочитанных, поэтому после прочтения
 * следующее событие создаёт новую строку.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    type: text("type").$type<NotificationType>().notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    href: text("href"),
    actorUserId: text("actor_user_id"),
    data: jsonb("data").$type<NotificationData>().notNull().default({}),
    groupKey: text("group_key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    /** Для почтовой рассылки (сводки): когда уведомление ушло письмом. Пока не заполняется. */
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_user_created_idx").on(t.userId, t.createdAt, t.id),
    index("notifications_user_unread_idx").on(t.userId).where(sql`${t.readAt} is null`),
    uniqueIndex("notifications_user_group_unread_idx")
      .on(t.userId, t.groupKey)
      .where(sql`${t.readAt} is null and ${t.groupKey} is not null`),
  ],
);
