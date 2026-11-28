import type { ApiMessage } from "@/lib/chat-types";
import type { RealtimeMessage } from "@/lib/realtime-types";
import type { SessionUser } from "@/lib/session";
import type { Outgoing } from "@/server/realtime/publish";
import { countersFor, markNotificationsRead, notify } from "@/server/notifications/service";
import { publish } from "@/server/realtime/publish";
import { threadPeerIds } from "./state";

export const chatGroupKey = (threadId: string) => `chat:${threadId}`;

function preview(message: ApiMessage) {
  if (message.text) return message.text;
  return message.file ? `Файл: ${message.file.filename}` : "";
}

/**
 * Новое сообщение: собеседникам — само сообщение, схлопнутое уведомление и свежие счётчики одним событием;
 * отправителю — копия для его остальных вкладок и устройств.
 */
export async function onChatMessage(me: SessionUser, threadId: string, message: ApiMessage) {
  const payload: RealtimeMessage = {
    id: message.id,
    senderId: message.senderId,
    text: message.text,
    createdAt: message.createdAt,
    time: message.time,
    file: message.file ?? null,
  };
  const peers = await threadPeerIds(threadId, me.id);
  const out: Outgoing[] = await Promise.all(
    peers.map(async (userId): Promise<Outgoing> => {
      const created = await notify(
        {
          userId,
          type: "chat.message",
          title: me.name || "Новое сообщение",
          body: preview(message),
          href: `/messages?thread=${encodeURIComponent(threadId)}`,
          actorUserId: me.id,
          data: { threadId },
          group: { key: chatGroupKey(threadId), mode: "count" },
        },
        { publish: false },
      );
      return {
        userIds: [userId],
        event: {
          type: "chat.message",
          threadId,
          message: payload,
          notification: created?.notification,
          counters: created?.counters ?? (await countersFor(userId)),
        },
      };
    }),
  );
  out.push({ userIds: [me.id], event: { type: "chat.message", threadId, message: payload } });
  await publish(out);
}

/** Прочтение: собеседник видит «прочитано», остальные вкладки читателя — обновлённые счётчики. */
export async function onChatRead(me: SessionUser, threadId: string, readAt: Date) {
  await markNotificationsRead(me.id, { groupKeys: [chatGroupKey(threadId)] });
  const [peers, counters] = await Promise.all([threadPeerIds(threadId, me.id), countersFor(me.id)]);
  const event = { type: "chat.read", threadId, userId: me.id, readAt: readAt.getTime() } as const;
  await publish([
    { userIds: peers, event },
    { userIds: [me.id], event: { ...event, counters } },
  ]);
}

export async function onChatTyping(me: SessionUser, threadId: string) {
  const peers = await threadPeerIds(threadId, me.id);
  await publish([{ userIds: peers, event: { type: "chat.typing", threadId, userId: me.id } }]);
}
