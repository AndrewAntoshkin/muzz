"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthShell, reloadTo } from "../AuthShell";

export function VerifyView() {
  const token = useSearchParams().get("token") || "";
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  return (
    <AuthShell>
      <div className="auth-creds">
        <h1>Подтверждение почты</h1>
        {done ? (
          <>
            <p>Почта подтверждена. Теперь с неё можно восстановить пароль.</p>
            <button type="button" className="btn-primary" onClick={() => reloadTo("/settings")}>
              Перейти в настройки
            </button>
          </>
        ) : !token ? (
          <>
            <p>В ссылке нет кода. Запросите письмо ещё раз в настройках.</p>
            <Link href="/auth?mode=login" className="btn-primary auth-text-btn">
              Ко входу
            </Link>
          </>
        ) : (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              void fetch("/api/auth/verify", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
              })
                .then(async (res) => {
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) throw new Error(data.error || "Ошибка");
                  setDone(true);
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : "Ошибка"))
                .finally(() => setBusy(false));
            }}
          >
            <p className="auth-hint">Нажмите кнопку, чтобы подтвердить почту. Ссылка одноразовая.</p>
            {error ? <p className="auth-error">{error}</p> : null}
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Проверяем…" : "Подтвердить почту"}
            </button>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
