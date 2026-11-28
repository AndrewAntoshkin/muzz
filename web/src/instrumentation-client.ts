import * as Sentry from "@sentry/nextjs";
import { ApiError } from "@/lib/api-client";
import { sentryDsn, sentryOptions } from "@/lib/observability/sentry";

const dsn = sentryDsn("client");

if (dsn) {
  const options = sentryOptions("client", dsn);
  Sentry.init({
    ...options,
    denyUrls: [/^(chrome|moz|safari(-web)?)-extension:\/\//],
    ignoreErrors: [/ResizeObserver loop/],
    beforeSend(event, hint) {
      // Отказы API (4xx) и обрыв сети (status 0) — штатные ситуации, интерфейс показывает их сам.
      if (hint.originalException instanceof ApiError && hint.originalException.status < 500) return null;
      return options.beforeSend(event);
    },
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
