import { scrubEvent } from "./scrub";

/**
 * Общие настройки Sentry для браузера, Node.js и Edge. Подходит любой
 * Sentry-совместимый приёмник: sentry.io, self-hosted Sentry, GlitchTip.
 */

export type SentryRuntime = "client" | "server" | "edge";

const HEALTH_CHECK = /\/api\/health\b/;

/** Заголовки запроса, которые попадают в события; остальные (cookie, authorization…) не собираются. */
const REQUEST_HEADERS = ["user-agent", "accept-language", "content-type", "content-length", "referer", "x-request-id", "x-vercel-id"];

function sampleRate(raw: string | undefined, fallback: number) {
  const value = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
  return value >= 0 && value <= 1 ? value : fallback;
}

/** DSN проекта. Без него SDK не инициализируется и ничего не отправляет. */
export function sentryDsn(runtime: SentryRuntime): string | undefined {
  const serverDsn = runtime === "client" ? undefined : process.env.SENTRY_DSN;
  return serverDsn || process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;
}

function environment(runtime: SentryRuntime): string {
  if (runtime === "client") {
    return process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT || process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.NODE_ENV;
  }
  return (
    process.env.SENTRY_ENVIRONMENT ||
    process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ||
    process.env.VERCEL_ENV ||
    process.env.NODE_ENV
  );
}

function tracesSampleRate(runtime: SentryRuntime) {
  const serverRate = runtime === "client" ? undefined : process.env.SENTRY_TRACES_SAMPLE_RATE;
  const fallback = process.env.NODE_ENV === "production" ? 0.1 : 1;
  return sampleRate(serverRate || process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE, fallback);
}

/**
 * Release не задаём: `withSentryConfig` при сборке подставляет SHA коммита
 * (`SENTRY_RELEASE` → `VERCEL_GIT_COMMIT_SHA` и другие CI-переменные → `git rev-parse HEAD`).
 */
export function sentryOptions(runtime: SentryRuntime, dsn: string) {
  const rate = tracesSampleRate(runtime);
  return {
    dsn,
    environment: environment(runtime),
    tracesSampler: (ctx: { name: string; normalizedRequest?: { url?: string }; inheritOrSampleWith: (rate: number) => number }) =>
      HEALTH_CHECK.test(`${ctx.name} ${ctx.normalizedRequest?.url ?? ""}`) ? 0 : ctx.inheritOrSampleWith(rate),
    // Классические транзакции вместо потоковых спанов: их принимают self-hosted Sentry и GlitchTip,
    // и только для них вызывается beforeSendTransaction.
    traceLifecycle: "static" as const,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: REQUEST_HEADERS }, response: false },
      httpBodies: [],
      urlQueryParams: true,
      databaseQueryData: false,
      stackFrameVariables: false,
    },
    beforeSend: scrubEvent,
    beforeSendTransaction: scrubEvent,
  };
}
