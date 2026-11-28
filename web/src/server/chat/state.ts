import { and, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";

const { chatThreadMembers } = schema;

type Row = Record<string, unknown>;

/** Сколько диалогов с непрочитанными сообщениями от собеседников (то же правило, что `unread` в списке диалогов). */
export async function chatUnreadCount(userId: string) {
  const rows = (await db.execute(sql`
    select count(*)::int as n
    from chat_thread_members m
    where m.user_id = ${userId}
      and exists (
        select 1 from chat_messages cm
        where cm.thread_id = m.thread_id
          and cm.sender_id <> m.user_id
          and cm.created_at > coalesce(m.last_read_at, '-infinity'::timestamptz)
      )
  `)) as unknown as Row[];
  return Number(rows[0]?.n ?? 0);
}

/**
 * Менялось ли что-то в диалогах пользователя после `since`: новые сообщения и диалоги (updated_at)
 * или чьё-то прочтение (last_read_at любого участника, в том числе своё на другом устройстве).
 */
export async function chatChangedSince(userId: string, since: Date) {
  const rows = (await db.execute(sql`
    select exists (
      select 1
      from chat_thread_members m
      join chat_threads t on t.id = m.thread_id
      join chat_thread_members o on o.thread_id = m.thread_id
      where m.user_id = ${userId}
        and (t.updated_at > ${since.toISOString()}::timestamptz or o.last_read_at > ${since.toISOString()}::timestamptz)
    ) as changed
  `)) as unknown as Row[];
  return Boolean(rows[0]?.changed);
}

/** Остальные участники диалога — адресаты событий о нём. */
export async function threadPeerIds(threadId: string, exceptUserId: string) {
  const rows = await db
    .select({ userId: chatThreadMembers.userId })
    .from(chatThreadMembers)
    .where(and(eq(chatThreadMembers.threadId, threadId), ne(chatThreadMembers.userId, exceptUserId)));
  return rows.map((r) => r.userId);
}

export async function isThreadMember(threadId: string, userId: string) {
  const rows = await db
    .select({ userId: chatThreadMembers.userId })
    .from(chatThreadMembers)
    .where(and(eq(chatThreadMembers.threadId, threadId), eq(chatThreadMembers.userId, userId)))
    .limit(1);
  return rows.length > 0;
}
