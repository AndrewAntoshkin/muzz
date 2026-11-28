"use client";

import Link from "next/link";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { ROLE_SWITCH, type RoleId } from "@/lib/roles";
import { AuthShell, reloadTo } from "./AuthShell";
import { useTurnstile } from "./turnstile";

type Creds = { login: string; password: string; email: string; emailSent: boolean };

export function AuthView({
  demoEnabled = false,
  captchaSiteKey = null,
}: {
  demoEnabled?: boolean;
  captchaSiteKey?: string | null;
}) {
  const searchParams = useSearchParams();
  const next = searchParams.get("next") || "/";
  const [mode, setMode] = useState<"register" | "login">(searchParams.get("mode") === "login" ? "login" : "register");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<RoleId>("actor");
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creds, setCreds] = useState<Creds | null>(null);
  const [website, setWebsite] = useState("");
  const [copied, setCopied] = useState(false);
  const { ref: captchaRef, token: captchaToken, reset: resetCaptcha } = useTurnstile(
    captchaSiteKey,
    mode === "register" && !creds,
  );

  async function enter(path: string, body?: unknown) {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(path, {
        method: "POST",
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = (await res.json()) as {
        error?: string;
        login?: string;
        password?: string;
        email?: string;
        emailSent?: boolean;
      };
      if (!res.ok) {
        if (captchaSiteKey) resetCaptcha();
        throw new Error(data.error || "Ошибка");
      }
      if (data.login && data.password) {
        setCreds({
          login: data.login,
          password: data.password,
          email: data.email || "",
          emailSent: Boolean(data.emailSent),
        });
        return;
      }
      reloadTo(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      {creds ? (
        <div className="auth-creds">
          <h1>Аккаунт создан</h1>
          <p>Сохраните логин и пароль — пароль больше не покажем.</p>
          <dl className="detail-kv">
            <dt>Логин</dt>
            <dd>
              <code>{creds.login}</code>
            </dd>
            <dt>Пароль</dt>
            <dd>
              <code>{creds.password}</code>
            </dd>
            {creds.email ? (
              <>
                <dt>Почта</dt>
                <dd>
                  <code>{creds.email}</code>
                </dd>
              </>
            ) : null}
          </dl>
          <p className={creds.emailSent ? "auth-hint" : "auth-error"}>
            {creds.emailSent
              ? "На почту отправили ссылку для подтверждения. Она действует 48 часов."
              : "Письмо не ушло. Отправить ссылку ещё раз можно в настройках."}
          </p>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(`Логин: ${creds.login}\nПароль: ${creds.password}\nПочта: ${creds.email}`)
                .then(() => setCopied(true));
            }}
          >
            {copied ? "Скопировано" : "Скопировать логин и пароль"}
          </button>
          <button type="button" className="btn-primary" onClick={() => reloadTo(next)}>
            Войти в Кадр
          </button>
        </div>
      ) : (
        <>
          <div className="search-tabs auth-card__tabs">
            <button
              type="button"
              className={mode === "register" ? "search-tab is-on" : "search-tab"}
              onClick={() => setMode("register")}
            >
              Регистрация
            </button>
            <button
              type="button"
              className={mode === "login" ? "search-tab is-on" : "search-tab"}
              onClick={() => setMode("login")}
            >
              Вход
            </button>
          </div>

          {mode === "register" ? (
            <form
              className="auth-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (captchaSiteKey && !captchaToken) {
                  setError("Подтвердите, что вы не робот");
                  return;
                }
                void enter("/api/auth/register", { firstName, lastName, email, role, captcha: captchaToken, website });
              }}
            >
              <label>
                Имя
                <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required autoComplete="given-name" />
              </label>
              <label>
                Фамилия
                <input value={lastName} onChange={(e) => setLastName(e.target.value)} required autoComplete="family-name" />
              </label>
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
              <fieldset className="auth-roles">
                <legend>Кто вы</legend>
                <div className="search-filter__chips">
                  {ROLE_SWITCH.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={role === key ? "search-chip is-on" : "search-chip"}
                      onClick={() => setRole(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>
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
              <p className="auth-hint">Пароль придумаем сами и покажем один раз. На почту придёт ссылка, чтобы её подтвердить.</p>
              {error ? <p className="auth-error">{error}</p> : null}
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? "Создаём…" : "Зарегистрироваться"}
              </button>
            </form>
          ) : (
            <form
              className="auth-form"
              onSubmit={(e) => {
                e.preventDefault();
                void enter("/api/auth/login", { login, password });
              }}
            >
              <label>
                Логин
                <input value={login} onChange={(e) => setLogin(e.target.value)} required autoComplete="username" />
              </label>
              <label>
                Пароль
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
              </label>
              <Link href="/auth/forgot" className="auth-text-link">
                Забыли пароль?
              </Link>
              {error ? <p className="auth-error">{error}</p> : null}
              <button type="submit" className="btn-primary" disabled={busy}>
                {busy ? "Входим…" : "Войти"}
              </button>
            </form>
          )}

          {demoEnabled ? (
            <button type="button" className="btn-secondary auth-demo" disabled={busy} onClick={() => void enter("/api/auth/demo")}>
              Войти демо-аккаунтом
            </button>
          ) : null}
        </>
      )}
    </AuthShell>
  );
}
