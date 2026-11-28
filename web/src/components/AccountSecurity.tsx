"use client";

import { useEffect, useState } from "react";

type EmailStatus = {
  email: string | null;
  verified: boolean;
  pendingEmail: string | null;
  emailSent?: boolean;
  unchanged?: boolean;
};

export function AccountSecurity() {
  const [status, setStatus] = useState<EmailStatus | null>(null);
  const [emailInput, setEmailInput] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [emailNote, setEmailNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [passwordNote, setPasswordNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/auth/email", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as EmailStatus;
        if (cancelled) return;
        setStatus(data);
        setEmailInput(data.pendingEmail || data.email || "");
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  function applyEmail(data: EmailStatus, note: { ok: boolean; text: string }) {
    setStatus(data);
    setEmailInput(data.pendingEmail || data.email || "");
    setEmailNote(note);
  }

  const needsLink = Boolean(status && (status.pendingEmail || (status.email && !status.verified)));

  return (
    <>
      <section className="detail-block kadr-form-card">
        <h2 className="detail-block__title">Почта</h2>
        {status ? (
          <dl className="detail-kv">
            <dt>Сейчас</dt>
            <dd>{status.email ? <code>{status.email}</code> : "не указана"}</dd>
            <dt>Статус</dt>
            <dd>{status.email ? (status.verified ? "подтверждена" : "не подтверждена") : "—"}</dd>
            {status.pendingEmail ? (
              <>
                <dt>Новая</dt>
                <dd>
                  <code>{status.pendingEmail}</code>
                </dd>
              </>
            ) : null}
          </dl>
        ) : (
          <p className="settings-page__hint">Загрузка…</p>
        )}
        <p className="settings-page__hint">
          {status?.pendingEmail
            ? "Пока новая почта не подтверждена, восстановление пароля приходит на текущую."
            : status?.email
              ? "Ссылка для подтверждения действует 48 часов. Сброс пароля приходит на эту почту и тоже её подтверждает."
              : "Укажите почту, чтобы можно было восстановить пароль."}
        </p>
        <form
          className="kadr-form account-security"
          onSubmit={(e) => {
            e.preventDefault();
            setEmailBusy(true);
            setEmailNote(null);
            void fetch("/api/auth/email", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: emailInput }),
            })
              .then(async (res) => {
                const data = (await res.json()) as EmailStatus & { error?: string };
                if (!res.ok) throw new Error(data.error || "Ошибка");
                if (data.unchanged && data.verified) {
                  applyEmail(data, { ok: true, text: "Эта почта уже подтверждена." });
                } else if (data.emailSent) {
                  applyEmail(data, { ok: true, text: "Отправили ссылку. Она действует 48 часов." });
                } else if (data.verified && !data.pendingEmail) {
                  applyEmail(data, { ok: true, text: "Оставили прежнюю почту." });
                } else {
                  applyEmail(data, { ok: false, text: "Почту сохранили, но письмо не ушло. Отправьте ссылку ещё раз." });
                }
              })
              .catch((err: unknown) => setEmailNote({ ok: false, text: err instanceof Error ? err.message : "Ошибка" }))
              .finally(() => setEmailBusy(false));
          }}
        >
          <label className="kadr-field">
            Почта
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              required
              autoComplete="email"
              inputMode="email"
              spellCheck={false}
            />
          </label>
          {emailNote ? <p className={emailNote.ok ? "form-note form-note--ok" : "auth-error"}>{emailNote.text}</p> : null}
          <div className="account-security__actions">
            <button type="submit" className="btn-primary" disabled={emailBusy || !status}>
              {emailBusy ? "Сохраняем…" : "Сохранить почту"}
            </button>
            {needsLink ? (
              <button
                type="button"
                className="btn-secondary"
                disabled={resendBusy}
                onClick={() => {
                  setResendBusy(true);
                  setEmailNote(null);
                  void fetch("/api/auth/email/resend", { method: "POST", credentials: "include" })
                    .then(async (res) => {
                      const data = (await res.json()) as EmailStatus & { error?: string };
                      if (!res.ok) throw new Error(data.error || "Ошибка");
                      applyEmail(
                        data,
                        data.emailSent
                          ? { ok: true, text: "Отправили ссылку ещё раз." }
                          : { ok: false, text: "Письмо не ушло. Попробуйте позже." },
                      );
                    })
                    .catch((err: unknown) => setEmailNote({ ok: false, text: err instanceof Error ? err.message : "Ошибка" }))
                    .finally(() => setResendBusy(false));
                }}
              >
                {resendBusy ? "Отправляем…" : "Отправить ссылку ещё раз"}
              </button>
            ) : null}
          </div>
        </form>
      </section>

      <section className="detail-block kadr-form-card">
        <h2 className="detail-block__title">Пароль</h2>
        <p className="settings-page__hint">После смены другие устройства выйдут из аккаунта. Этот браузер останется.</p>
        <form
          className="kadr-form account-security"
          onSubmit={(e) => {
            e.preventDefault();
            if (newPassword !== confirm) {
              setPasswordNote({ ok: false, text: "Пароли не совпадают" });
              return;
            }
            setPasswordBusy(true);
            setPasswordNote(null);
            void fetch("/api/auth/password", {
              method: "POST",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ currentPassword, newPassword, confirm }),
            })
              .then(async (res) => {
                const data = (await res.json()) as { error?: string };
                if (!res.ok) throw new Error(data.error || "Ошибка");
                setCurrentPassword("");
                setNewPassword("");
                setConfirm("");
                setPasswordNote({ ok: true, text: "Пароль обновлён. Другие устройства вышли из аккаунта." });
              })
              .catch((err: unknown) => setPasswordNote({ ok: false, text: err instanceof Error ? err.message : "Ошибка" }))
              .finally(() => setPasswordBusy(false));
          }}
        >
          <label className="kadr-field">
            Текущий пароль
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </label>
          <label className="kadr-field">
            Новый пароль
            <input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
          </label>
          <label className="kadr-field">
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
          {passwordNote ? <p className={passwordNote.ok ? "form-note form-note--ok" : "auth-error"}>{passwordNote.text}</p> : null}
          <div className="account-security__actions">
            <button type="submit" className="btn-primary" disabled={passwordBusy}>
              {passwordBusy ? "Сохраняем…" : "Сменить пароль"}
            </button>
          </div>
        </form>
      </section>
    </>
  );
}
