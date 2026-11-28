import { userChannel, type RealtimeClientConfig, type RealtimeTransport } from "@/lib/realtime-types";

/**
 * Pusher-совместимый провайдер: Pusher Channels, Ably (через Pusher protocol adapter) или свой Soketi.
 * Сервер публикует события HTTP-запросом (подходит для serverless), браузер слушает WebSocket.
 */
export type PusherConfig = {
  appId: string;
  key: string;
  secret: string;
  tls: boolean;
  restHost: string;
  restPort: number;
  wsHost: string;
  wsPort: number;
};

function env(name: string) {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function pusherConfig(): PusherConfig | null {
  const appId = env("PUSHER_APP_ID");
  const key = env("PUSHER_KEY");
  const secret = env("PUSHER_SECRET");
  if (!appId || !key || !secret) return null;
  const cluster = env("PUSHER_CLUSTER") ?? "eu";
  const host = env("PUSHER_HOST");
  const tls = env("PUSHER_USE_TLS") !== "0";
  const port = Number(env("PUSHER_PORT")) || (tls ? 443 : 80);
  return {
    appId,
    key,
    secret,
    tls,
    restHost: host ?? `api-${cluster}.pusher.com`,
    restPort: port,
    wsHost: env("PUSHER_WS_HOST") ?? host ?? `ws-${cluster}.pusher.com`,
    wsPort: Number(env("PUSHER_WS_PORT")) || port,
  };
}

let warnedMisconfig = false;

/**
 * Транспорт выбирается окружением, код клиента и сервера от него не зависит:
 * - `pusher` — если заданы PUSHER_APP_ID/KEY/SECRET (или явно REALTIME_PROVIDER=pusher);
 * - `sse` — по умолчанию вне Vercel: свой поток Server-Sent Events + Postgres LISTEN/NOTIFY между инстансами;
 * - `poll` — по умолчанию на Vercel без Pusher, а также аварийный режим без push: клиенты опрашивают /api/realtime с backoff.
 */
export function realtimeTransport(): RealtimeTransport {
  const forced = env("REALTIME_PROVIDER");
  if (forced === "poll") return "poll";
  if (forced === "sse") return "sse";
  const pusher = pusherConfig();
  if (forced === "pusher" && !pusher) {
    if (!warnedMisconfig) {
      warnedMisconfig = true;
      console.error("[realtime] REALTIME_PROVIDER=pusher, но нет PUSHER_APP_ID/PUSHER_KEY/PUSHER_SECRET — работаем опросом");
    }
    return "poll";
  }
  if (pusher) return "pusher";
  // Serverless (Vercel): долгоживущий SSE и LISTEN/NOTIFY через пулер Neon не работают — без Pusher опрашиваем.
  if (env("VERCEL")) return "poll";
  return "sse";
}

export function clientConfig(userId: string): RealtimeClientConfig {
  const transport = realtimeTransport();
  if (transport === "pusher") {
    const cfg = pusherConfig()!;
    return {
      transport,
      key: cfg.key,
      wsHost: cfg.wsHost,
      wsPort: cfg.wsPort,
      tls: cfg.tls,
      channel: userChannel(userId),
      authEndpoint: "/api/realtime/auth",
    };
  }
  if (transport === "sse") return { transport, url: "/api/realtime/stream" };
  return { transport };
}

/**
 * Прямое (не pooled) подключение для LISTEN. PgBouncer в transaction mode (Neon `-pooler`) LISTEN не держит,
 * а NOTIFY через пул проходит нормально, поэтому публикуем через обычный `db`, а слушаем отдельным соединением.
 */
export function listenDatabaseUrl() {
  const explicit = env("REALTIME_DATABASE_URL") ?? env("DATABASE_URL_UNPOOLED");
  if (explicit) return explicit;
  const url = env("DATABASE_URL");
  if (!url) return undefined;
  // Соглашение Neon: ep-xxx-pooler.region… — пул, ep-xxx.region… — прямое подключение к той же базе.
  return url.replace(/(@[^/:@]+)-pooler\./, "$1.");
}
