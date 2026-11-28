"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    Sentry.captureException(error, error.digest ? { tags: { digest: error.digest } } : undefined);
  }, [error]);

  return (
    <html lang="ru">
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          background: "#121212",
          color: "#f2f2f2",
          fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
        }}
      >
        <main style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 22, margin: "0 0 12px" }}>Что-то пошло не так</h1>
          <p style={{ margin: "0 0 20px", lineHeight: 1.5, opacity: 0.75 }}>
            Страница не загрузилась из-за ошибки. Попробуйте ещё раз — если не поможет, обновите страницу.
          </p>
          <button
            type="button"
            onClick={() => retry()}
            style={{
              padding: "10px 20px",
              border: 0,
              borderRadius: 10,
              background: "#f2f2f2",
              color: "#121212",
              font: "inherit",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Попробовать снова
          </button>
          {error.digest ? <p style={{ marginTop: 16, fontSize: 12, opacity: 0.5 }}>Код ошибки: {error.digest}</p> : null}
        </main>
      </body>
    </html>
  );
}
