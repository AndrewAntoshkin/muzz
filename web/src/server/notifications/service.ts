import { and, desc, eq, inArray, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { db, schema } from "@/db";
import { newId } from "@/lib/identity";
import {
  isNotificationType,
  type NotificationData,
  type NotificationDto,
  type NotificationType,
} from "@/lib/notification-types";
import type { Counters } from "@/lib/realtime-types";
import { defer } from "@/server/defer";
import { chatChangedSince, chatUnreadCount } from "@/server/chat/state";
import { publish } from "@/server/realtime/publish";
import { notifyByEmail } from "./email";

const { notifications } = schema;
type Row = typeof notifications.$inferSelect;

export const NOTIFICATIONS_PAGE = 20;
const TITLE_MAX = 140;
const BODY_MAX = 300;

export type NotificationInput = {
  userId: string;
  type: NotificationType;
  title: string;
  body?: string;
  href?: string | null;
  actorUserId?: string | null;
  data?: NotificationData;
  /**
   * Группа для схлопывания: пока уведомление группы не прочитано, новое событие обновляет его, а не добавляет строку.
   * `count` — копить счётчик («3 сообщения»), `replace` — просто показать последнее (новый статус отклика).
   */
  group?: { key: string; mode: "count" | "replace" };
};

function oneLine(text: string, max: number) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

export function toNotificationDto(row: Row): NotificationDto {
  return {
    id: row.id,
    type: isNotificationType(row.type) ? row.type : "system",
    title: row.title,
    body: row.body,
    href: row.href,
    createdAt: row.createdAt.getTime(),
    readAt: row.readAt ? row.readAt.getTime() : null,
    count: Math.max(1, Number(row.data?.count) || 1),
  };
}

export async function unreadNotificationCount(userId: string) {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.n ?? 0);
}

export async function countersFor(userId: string): Promise<Counters> {
  const [chat, unread] = await Promise.all([chatUnreadCount(userId), unreadNotificationCount(userId)]);
  return { chat, notifications: unread, at: Date.now() };
}

export async function notificationsChangedSince(userId: string, since: Date) {
  const [row] = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        or(sql`${notifications.createdAt} > ${since.toISOString()}::timestamptz`, sql`${notifications.readAt} > ${since.toISOString()}::timestamptz`),
      ),
    )
    .limit(1);
  return Boolean(row);
}

export async function changedSince(userId: string, since: Date) {
  const [chat, notificationsChanged] = await Promise.all([chatChangedSince(userId, since), notificationsChangedSince(userId, since)]);
  return { chat, notifications: notificationsChanged };
}

/** Записать уведомление (или схлопнуть с непрочитанным той же группы). Время — из JS, с точностью до мс: на нём держится курсор. */
async function upsert(input: NotificationInput) {
  const now = new Date();
  const values = {
    id: newId("ntf"),
    userId: input.userId,
    type: input.type,
    title: oneLine(input.title, TITLE_MAX) || "Кадр",
    body: oneLine(input.body ?? "", BODY_MAX),
    href: input.href ?? null,
    actorUserId: input.actorUserId ?? null,
    data: { ...input.data, count: 1 },
    groupKey: input.group?.key ?? null,
    createdAt: now,
  };
  if (!input.group) {
    const [row] = await db.insert(notifications).values(values).returning();
    return { row, collapsed: false };
  }
  const data =
    input.group.mode === "count"
      ? sql`excluded.data || jsonb_build_object('count', coalesce((${notifications.data}->>'count')::int, 1) + 1)`
      : sql`excluded.data`;
  const [row] = await db
    .insert(notifications)
    .values(values)
    .onConflictDoUpdate({
      target: [notifications.userId, notifications.groupKey],
      targetWhere: sql`${notifications.readAt} is null and ${notifications.groupKey} is not null`,
      set: {
        type: sql`excluded.type`,
        title: sql`excluded.title`,
        body: sql`excluded.body`,
        href: sql`excluded.href`,
        actorUserId: sql`excluded.actor_user_id`,
        data,
        createdAt: sql`excluded.created_at`,
      },
    })
    .returning();
  return { row, collapsed: row.id !== values.id };
}

/**
 * Создать уведомление. Не бросает: уведомление — побочный эффект действия, а не его часть.
 * `publish: false` — событие доставит вызывающий код (например, вместе с самим сообщением чата).
 */
export async function notify(input: NotificationInput, opts: { publish?: boolean } = {}) {
  try {
    const { row, collapsed } = await upsert(input);
    const notification = toNotificationDto(row);
    const counters = await countersFor(input.userId);
    if (opts.publish !== false) {
      await publish([{ userIds: [input.userId], event: { type: "notification.created", notification, counters } }]);
    }
    await notifyByEmail(input.userId, notification, collapsed);
    return { notification, counters };
  } catch (err) {
    console.error("[notifications] notify failed", err);
    return null;
  }
}

/** То же, но после ответа: для мест, где действие пользователя не должно ждать уведомлений. */
export function notifyLater(inputs: NotificationInput[]) {
  if (inputs.length) defer(() => Promise.all(inputs.map((input) => notify(input))));
}

function parseCursor(cursor: string | null | undefined) {
  if (!cursor) return null;
  const sep = cursor.indexOf("_");
  const at = Number(cursor.slice(0, sep));
  const id = cursor.slice(sep + 1);
  if (sep < 1 || !Number.isFinite(at) || !id) return null;
  return { at: new Date(at), id };
}

export async function listNotifications(userId: string, opts: { cursor?: string | null; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? NOTIFICATIONS_PAGE, 1), 50);
  const conds: SQL[] = [eq(notifications.userId, userId)];
  const cursor = parseCursor(opts.cursor);
  if (cursor) {
    conds.push(sql`(${notifications.createdAt}, ${notifications.id}) < (${cursor.at.toISOString()}::timestamptz, ${cursor.id})`);
  }
  const [rows, counters] = await Promise.all([
    db
      .select()
      .from(notifications)
      .where(and(...conds))
      .orderBy(desc(notifications.createdAt), desc(notifications.id))
      .limit(limit + 1),
    countersFor(userId),
  ]);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    items: page.map(toNotificationDto),
    nextCursor: rows.length > limit && last ? `${last.createdAt.getTime()}_${last.id}` : null,
    counters,
  };
}

/**
 * Отметить прочитанными: конкретные id, группы (например, открытый диалог) или всё, что создано не позже `upTo`.
 * Остальным вкладкам и устройствам пользователя уходит событие, чтобы счётчики везде совпали.
 */
export async function markNotificationsRead(
  userId: string,
  target: { ids: string[] } | { groupKeys: string[] } | { upTo: number },
) {
  const readAt = new Date();
  const conds: SQL[] = [eq(notifications.userId, userId), isNull(notifications.readAt)];
  if ("ids" in target) {
    if (!target.ids.length) return null;
    conds.push(inArray(notifications.id, target.ids));
  } else if ("groupKeys" in target) {
    if (!target.groupKeys.length) return null;
    conds.push(inArray(notifications.groupKey, target.groupKeys));
  } else {
    conds.push(lte(notifications.createdAt, new Date(target.upTo)));
  }
  const rows = await db
    .update(notifications)
    .set({ readAt })
    .where(and(...conds))
    .returning({ id: notifications.id });
  if (!rows.length) return null;

  const counters = await countersFor(userId);
  const ids = rows.map((r) => r.id);
  const event =
    "upTo" in target && ids.length > 50
      ? ({ type: "notification.read", upTo: target.upTo, readAt: readAt.getTime(), counters } as const)
      : ({ type: "notification.read", ids, readAt: readAt.getTime(), counters } as const);
  defer(() => publish([{ userIds: [userId], event }]));
  return { ids, readAt: readAt.getTime(), counters };
}
