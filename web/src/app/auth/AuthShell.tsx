"use client";

import { useEffect, type ReactNode } from "react";

/** Полная загрузка: новая cookie сессии читается при старте приложения, не на клиентском переходе. */
export function reloadTo(path: string) {
  window.location.assign(path);
}

export function AuthShell({ children }: { children: ReactNode }) {
  useEffect(() => {
    const prev = document.body.getAttribute("data-page");
    document.body.setAttribute("data-page", "auth");
    return () => {
      if (prev) document.body.setAttribute("data-page", prev);
    };
  }, []);

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-card__brand">
          <img src="/assets/logo.svg" alt="kadr" width={92} height={44} />
          <p className="auth-card__lead">Кастинги, анкеты и сообщения</p>
        </div>
        {children}
      </div>
    </div>
  );
}
