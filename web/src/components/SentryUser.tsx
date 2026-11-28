"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { useAuth } from "./AuthProvider";

/** Помечает браузерные события Sentry id пользователя — без имени, логина и email. */
export function SentryUser() {
  const id = useAuth().user?.id;
  useEffect(() => {
    Sentry.setUser(id ? { id } : null);
  }, [id]);
  return null;
}
