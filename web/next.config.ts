import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const nextConfig: NextConfig = {
  turbopack: {
    root: dirname(fileURLToPath(import.meta.url)),
  },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "akter1.ru" },
      { protocol: "https", hostname: "www.kinopoisk.ru" },
    ],
  },
};

// Source maps загружаются, только если заданы SENTRY_AUTH_TOKEN, SENTRY_ORG и SENTRY_PROJECT
// (+ SENTRY_URL для self-hosted Sentry / GlitchTip); без них сборка идёт как обычно.
export default withSentryConfig(nextConfig, {
  silent: !process.env.SENTRY_AUTH_TOKEN,
  telemetry: false,
  widenClientFileUpload: true,
  errorHandler: (err) => console.warn(`[sentry] source maps upload failed, build continues: ${err.message}`),
});
