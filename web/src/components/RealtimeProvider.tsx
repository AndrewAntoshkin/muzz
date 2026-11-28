"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { NotificationsStore, type NotificationsState } from "@/lib/notifications-store";
import { RealtimeClient, type RealtimeSignal, type RealtimeSnapshot } from "@/lib/realtime-client";
import { useAuth } from "./AuthProvider";
import { useWorkspace } from "./useWorkspace";

type RealtimeContextValue = { client: RealtimeClient; notifications: NotificationsStore } | null;

const RealtimeContext = createContext<RealtimeContextValue>(null);

const WORKSPACE_TYPES = new Set(["application.new", "application.status", "casting.invite", "project.update"]);
const WORKSPACE_REFRESH_GAP_MS = 3000;

/**
 * Realtime для настоящих аккаунтов: события чата, уведомления и счётчики. Демо-аккаунт живёт локально и сюда не подключается.
 * Должен стоять внутри WorkspaceProvider: события по откликам освежают снимок рабочего пространства.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { refresh } = useWorkspace();
  const userId = user && !user.isDemo ? user.id : null;
  const value = useMemo<RealtimeContextValue>(() => {
    if (!userId) return null;
    const client = new RealtimeClient(userId);
    return { client, notifications: new NotificationsStore(client) };
  }, [userId]);

  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    if (!value) return;
    const detach = value.notifications.attach();
    let lastRefresh = 0;
    const unsubscribe = value.client.subscribe((signal) => {
      const event = signal.kind === "event" ? signal.event : null;
      const touchesWorkspace = event?.type === "notification.created" && WORKSPACE_TYPES.has(event.notification.type);
      if (!touchesWorkspace && !(signal.kind === "resync" && signal.changed.notifications)) return;
      const now = Date.now();
      if (now - lastRefresh < WORKSPACE_REFRESH_GAP_MS) return;
      lastRefresh = now;
      void refreshRef.current();
    });
    value.client.start();
    return () => {
      value.client.stop();
      unsubscribe();
      detach();
    };
  }, [value]);

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime() {
  return useContext(RealtimeContext);
}

const noopSubscribe = () => () => {};
const nullSnapshot = () => null;

/** Статус соединения и счётчики. `null` — realtime не подключён (демо, гость). */
export function useRealtimeSnapshot(): RealtimeSnapshot | null {
  const ctx = useContext(RealtimeContext);
  return useSyncExternalStore(
    ctx ? ctx.client.subscribeSnapshot : noopSubscribe,
    ctx ? ctx.client.getSnapshot : nullSnapshot,
    nullSnapshot,
  );
}

/** Подписка на события и сигналы пересинхронизации. Обработчик можно не мемоизировать. */
export function useRealtimeSignal(handler: (signal: RealtimeSignal) => void) {
  const ctx = useContext(RealtimeContext);
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => ctx?.client.subscribe((signal) => ref.current(signal)), [ctx]);
}

const idleNotifications: NotificationsState = { items: [], nextCursor: null, status: "idle", loadingMore: false };
const idleState = () => idleNotifications;

export function useNotifications() {
  const ctx = useContext(RealtimeContext);
  const state = useSyncExternalStore(
    ctx ? ctx.notifications.subscribe : noopSubscribe,
    ctx ? ctx.notifications.getState : idleState,
    idleState,
  );
  return { state, store: ctx?.notifications ?? null };
}
