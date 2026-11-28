import { createHash, createHmac } from "node:crypto";
import { PUSHER_EVENT, userChannel } from "@/lib/realtime-types";
import type { PusherConfig } from "./config";
import type { Delivery } from "./publish";

/** Лимит Pusher Channels на одно событие — 10 КБ; Soketi и Ably пропускают больше. */
export const PUSHER_MAX_EVENT_BYTES = 9_500;
/** Сколько событий принимает один вызов /batch_events. */
const BATCH_SIZE = 10;

function hmac(secret: string, value: string) {
  return createHmac("sha256", secret).update(value).digest("hex");
}

/** Подпись подписки на приватный канал: `key:HMAC(secret, "socket_id:channel")`. */
export function channelAuth(cfg: PusherConfig, socketId: string, channel: string) {
  return `${cfg.key}:${hmac(cfg.secret, `${socketId}:${channel}`)}`;
}

/** POST в HTTP API с подписью запроса (Pusher HTTP API, auth_version 1.0). */
async function post(cfg: PusherConfig, path: string, payload: unknown) {
  const body = JSON.stringify(payload);
  const params: [string, string][] = [
    ["auth_key", cfg.key],
    ["auth_timestamp", String(Math.floor(Date.now() / 1000))],
    ["auth_version", "1.0"],
    ["body_md5", createHash("md5").update(body).digest("hex")],
  ];
  const query = params.map(([k, v]) => `${k}=${v}`).join("&");
  const signature = hmac(cfg.secret, ["POST", path, query].join("\n"));
  const url = `${cfg.tls ? "https" : "http"}://${cfg.restHost}:${cfg.restPort}${path}?${query}&auth_signature=${signature}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`pusher ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function pusherPublish(cfg: PusherConfig, deliveries: Delivery[]) {
  const batch = deliveries.flatMap(({ userIds, data }) =>
    userIds.map((id) => ({ channel: userChannel(id), name: PUSHER_EVENT, data })),
  );
  const path = `/apps/${cfg.appId}/batch_events`;
  for (let i = 0; i < batch.length; i += BATCH_SIZE) {
    await post(cfg, path, { batch: batch.slice(i, i + BATCH_SIZE) });
  }
}
