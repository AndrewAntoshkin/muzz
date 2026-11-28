"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthShell, reloadTo } from "../AuthShell";

export function ResetView() {
  const token = useSearchParams().get("token") || "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  return (
    <AuthShell>
      <div className="auth-creds">
        <h1>Новый пароль</h1>
        {done ? (
          <>
            <p>Пароль обновлён. Другие сессии этого аккаунта завершены.</p>
            <button type="button" className="btn-primary" onClick={() => reloadTo("/")}>
              Войти в Кадр
            </button>
          </>
        ) : !token ? (
          <>
            <p>В ссылке нет кода. Запросите письмо ещё раз.</p>
            <Link href="/auth/forgot" className="btn-primary auth-text-btn">
              Запросить ссылку
            </Link>
          </>
        ) : (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (password !== confirm) {
                setError("Пароли не совпадают");
                return;
              }
              setBusy(true);
              setError(null);
              void fetch("/api/auth/reset", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token, password, confirm }),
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
            <p className="auth-hint">Не короче 8 символов. После сохранения старые входы перестанут работать.</p>
            <label>
              Новый пароль
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </label>
            <label>
              Ещё раз
              <input
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                minLength={8}
                autoComplete="new-password"
              />
            </label>
            {error ? <p className="auth-error">{error}</p> : null}
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Сохраняем…" : "Сохранить пароль"}
            </button>
            <Link href="/auth/forgot" className="auth-text-link">
              Запросить новую ссылку
            </Link>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
