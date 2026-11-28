import { limitOr429 } from "@/lib/rate-limit";

/** Общий лимит на отправку сообщений — и текстом, и файлом: 20 в минуту, 1000 в сутки. */
export async function limitChatSend(userId: string) {
  return (
    (await limitOr429({ bucket: "chat:send:min", id: userId, max: 20, windowSec: 60 })) ??
    (await limitOr429({ bucket: "chat:send:day", id: userId, max: 1000, windowSec: 86400 }))
  );
}
