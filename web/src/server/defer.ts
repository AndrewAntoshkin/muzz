import { after } from "next/server";

/**
 * Работа после ответа: уведомления и realtime-события не задерживают отправителя.
 * На Vercel `after` держит функцию живой через waitUntil; вне запроса (скрипты) задача просто идёт в фоне.
 */
export function defer(task: () => Promise<unknown>) {
  const run = () =>
    task().catch((err) => {
      console.error("[defer]", err);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}
