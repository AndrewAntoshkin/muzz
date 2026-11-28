import type { RealtimeHello } from "@/lib/realtime-types";
import { changedSince, countersFor } from "@/server/notifications/service";

const MAX_SINCE_AGE_MS = 24 * 3600_000;

/** `since` из запроса клиента (мс серверного времени). */
export function parseSince(value: string | null) {
  const ms = Number(value);
  return value && Number.isFinite(ms) && ms > 0 ? ms : undefined;
}

/** Счётчики, серверное время и — если передан `since` — что изменилось с тех пор. */
export async function realtimeSnapshot(userId: string, since?: number): Promise<RealtimeHello> {
  const now = Date.now();
  const stale = since !== undefined && now - since > MAX_SINCE_AGE_MS;
  const [counters, changed] = await Promise.all([
    countersFor(userId),
    since === undefined || stale ? undefined : changedSince(userId, new Date(since)),
  ]);
  return { now, counters, changed: stale ? { chat: true, notifications: true } : changed };
}
