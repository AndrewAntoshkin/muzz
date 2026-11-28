import * as Sentry from "@sentry/nextjs";
import { jwtVerify } from "jose";
import { authSecretValue } from "@/lib/env";
import { SESSION_COOKIE } from "@/lib/session";
import { log } from "./log";
import { sentryDsn, sentryOptions } from "./sentry";

/** Серверная часть наблюдаемости (Node.js и Edge): Sentry, id запроса, пользователь, отправка ошибок. */

const REQUEST_ID = /^[\w.:-]{1,128}$/;

/** `x-vercel-id` на Vercel, `x-request-id` от балансировщика или nginx, иначе новый UUID. */
export function requestIdFrom(header: (name: string) => string | null | undefined): string {
  for (const name of ["x-vercel-id", "x-request-id"]) {
    const value = header(name)?.trim();
    if (value && REQUEST_ID.test(value)) return value;
  }
  return crypto.randomUUID();
}

function cookieValue(cookieHeader: string, name: string) {
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * Id пользователя из подписанной cookie сессии — без логина, имени и прочих данных профиля.
 * Только для пометки логов и событий, не для проверки доступа.
 */
export async function userIdFromCookieHeader(cookieHeader: string | null | undefined) {
  const token = cookieHeader ? cookieValue(cookieHeader, SESSION_COOKIE) : undefined;
  if (!token) return undefined;
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(authSecretValue()));
    return typeof payload.id === "string" ? payload.id : undefined;
  } catch {
    return undefined;
  }
}

/** Помечает серверные события Sentry id пользователя из cookie сессии запроса. */
function sessionUserIntegration() {
  return {
    name: "SessionUser",
    async processEvent(event: Sentry.Event) {
      if (event.user?.id) return event;
      const cookie = event.sdkProcessingMetadata?.normalizedRequest?.headers?.cookie;
      const id = await userIdFromCookieHeader(typeof cookie === "string" ? cookie : undefined);
      if (id) event.user = { ...event.user, id };
      return event;
    },
  };
}

/** Включает Sentry на сервере, если задан DSN; без него SDK не инициализируется и ничего не отправляет. */
export function initSentry(runtime: "server" | "edge") {
  const quiet = process.env.NEXT_PHASE === "phase-production-build";
  const dsn = sentryDsn(runtime);
  if (!dsn) {
    if (!quiet) log.info("sentry disabled: no DSN configured", { runtime });
    return;
  }
  const options = sentryOptions(runtime, dsn);
  const client = Sentry.init({ ...options, integrations: [sessionUserIntegration()] });
  if (!quiet) {
    log.info("sentry enabled", { runtime, environment: options.environment, release: client?.getOptions().release });
  }
}

type ReportContext = {
  /** Короткое описание для лога. */
  msg: string;
  level?: "error" | "warning";
  /** Попадают и в лог, и в теги Sentry, например `route`, `requestId`. */
  tags?: Record<string, string | undefined>;
  userId?: string;
};

/** Пишет ошибку в лог и отправляет в Sentry (если он подключён). */
export function reportError(err: unknown, { msg, level = "error", tags = {}, userId }: ReportContext) {
  const fields = { ...tags, userId, err };
  if (level === "warning") log.warn(msg, fields);
  else log.error(msg, fields);
  Sentry.withScope((scope) => {
    scope.setLevel(level);
    for (const [key, value] of Object.entries(tags)) if (value) scope.setTag(key, value);
    if (userId) scope.setUser({ id: userId });
    Sentry.captureException(err);
  });
}
