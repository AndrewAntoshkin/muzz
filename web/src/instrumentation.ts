import * as Sentry from "@sentry/nextjs";
import type { Instrumentation } from "next";
import { log } from "@/lib/observability/log";
import { initSentry, requestIdFrom, userIdFromCookieHeader } from "@/lib/observability/server";

export function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") initSentry("server");
  else if (process.env.NEXT_RUNTIME === "edge") initSentry("edge");
}

/** Необработанные ошибки рендера, route handlers и proxy: в лог и в Sentry. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const header = (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value[0] : value;
  };
  const requestId = requestIdFrom(header);
  const digest = err instanceof Error && "digest" in err && typeof err.digest === "string" ? err.digest : undefined;
  log.error("unhandled request error", {
    route: `${request.method} ${context.routePath}`,
    routeType: context.routeType,
    path: request.path,
    requestId,
    digest,
    userId: await userIdFromCookieHeader(header("cookie")),
    err,
  });
  Sentry.withScope((scope) => {
    scope.setTag("requestId", requestId);
    if (digest) scope.setTag("digest", digest);
    Sentry.captureRequestError(err, request, context);
  });
};
