"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "../AuthShell";
import { useTurnstile } from "../turnstile";

export function ForgotView({ captchaSiteKey = null }: { captchaSiteKey?: string | null }) {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const { ref: captchaRef, token: captchaToken, reset: resetCaptcha } = useTurnstile(captchaSiteKey, !done);

  return (
    <AuthShell>
      <div className="auth-creds">
        <h1>Сброс пароля</h1>
        {done ? (
          <>
            <p>{done}</p>
            <Link href="/auth?mode=login" className="btn-primary auth-text-btn">
              Вернуться ко входу
            </Link>
          </>
        ) : (
          <form
            className="auth-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (captchaSiteKey && !captchaToken) {
                setError("Подтвердите, что вы не робот");
                return;
              }
              setBusy(true);
              setError(null);
              void fetch("/api/auth/forgot", {
                method: "POST",
                credentials: "include",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email, captcha: captchaToken, website }),
              })
                .then(async (res) => {
                  const data = (await res.json()) as { error?: string };
                  if (!res.ok) {
                    if (captchaSiteKey) resetCaptcha();
                    throw new Error(data.error || "Ошибка");
                  }
                  setDone(
                    `Если ${email.trim()} указана в аккаунте, мы отправили ссылку для сброса пароля. Она действует 30 минут и сработает один раз.`,
                  );
                })
                .catch((err: unknown) => setError(err instanceof Error ? err.message : "Ошибка"))
                .finally(() => setBusy(false));
            }}
          >
            <p className="auth-hint">Укажите почту аккаунта. Если она у нас есть, отправим ссылку для нового пароля.</p>
            <label>
              Почта
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                inputMode="email"
                spellCheck={false}
              />
            </label>
            <input
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              aria-hidden="true"
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              style={{ position: "absolute", left: "-9999px", width: 1, height: 1, opacity: 0 }}
            />
            {captchaSiteKey ? <div ref={captchaRef} /> : null}
            {error ? <p className="auth-error">{error}</p> : null}
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Отправляем…" : "Отправить ссылку"}
            </button>
            <Link href="/auth?mode=login" className="auth-text-link">
              Вернуться ко входу
            </Link>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
