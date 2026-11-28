import type { NotificationDto } from "./notification-types";
import type { RealtimeClient, RealtimeSignal } from "./realtime-client";
import type { Counters } from "./realtime-types";

export type NotificationsState = {
  items: NotificationDto[];
  nextCursor: string | null;
  status: "idle" | "loading" | "ready" | "error";
  loadingMore: boolean;
};

type Page = { items: NotificationDto[]; nextCursor: string | null; counters?: Counters; error?: string };

const byNewest = (a: NotificationDto, b: NotificationDto) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1);

/**
 * Лента колокольчика. Первая страница грузится при первом открытии, дальше её держат свежей realtime-события;
 * после разрыва соединения (resync) — перечитывается. Счётчик непрочитанного живёт в RealtimeClient.
 */
export class NotificationsStore {
  private state: NotificationsState = { items: [], nextCursor: null, status: "idle", loadingMore: false };
  private readonly listeners = new Set<() => void>();
  private loadSeq = 0;

  constructor(private readonly client: RealtimeClient) {}

  attach() {
    return this.client.subscribe((signal) => this.onSignal(signal));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = () => this.state;

  /** Первая страница. Без `force` повторно не грузит, если лента уже есть. */
  async load(force = false) {
    if (!force && (this.state.status === "ready" || this.state.status === "loading")) return;
    const seq = ++this.loadSeq;
    if (this.state.status !== "ready") this.set({ status: "loading" });
    const page = await this.fetchPage(null);
    if (seq !== this.loadSeq) return;
    if (!page) {
      if (this.state.status !== "ready") this.set({ status: "error" });
      return;
    }
    this.client.setCounters(page.counters);
    // Пока шёл запрос, могли прийти события: их строки свежее ответа, терять их нельзя.
    const merged = new Map(page.items.map((n) => [n.id, n]));
    const cutoff = page.nextCursor ? (page.items[page.items.length - 1]?.createdAt ?? 0) : 0;
    for (const n of this.state.items) {
      const known = merged.get(n.id);
      if (known ? n.createdAt > known.createdAt : n.createdAt >= cutoff) merged.set(n.id, n);
    }
    this.set({ items: Array.from(merged.values()).sort(byNewest), nextCursor: page.nextCursor, status: "ready" });
  }

  async loadMore() {
    const { nextCursor, loadingMore } = this.state;
    if (!nextCursor || loadingMore) return;
    this.set({ loadingMore: true });
    const page = await this.fetchPage(nextCursor);
    if (!page) {
      this.set({ loadingMore: false });
      return;
    }
    const seen = new Set(this.state.items.map((n) => n.id));
    this.set({
      items: [...this.state.items, ...page.items.filter((n) => !seen.has(n.id))],
      nextCursor: page.nextCursor,
      loadingMore: false,
    });
  }

  /** Прочитать конкретные уведомления или всё, что создано не позже `upTo`. Оптимистично: строки гаснут сразу. */
  async markRead(target: { ids: string[] } | { upTo: number }) {
    const now = Date.now();
    const hit = (n: NotificationDto) => n.readAt === null && ("ids" in target ? target.ids.includes(n.id) : n.createdAt <= target.upTo);
    if ("ids" in target && !target.ids.length) return;
    this.set({ items: this.state.items.map((n) => (hit(n) ? { ...n, readAt: now } : n)) });
    try {
      const res = await fetch("/api/notifications/read", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(target),
      });
      if (res.ok) this.client.setCounters(((await res.json()) as { counters?: Counters }).counters);
    } catch {
      /* событие notification.read или следующая сверка поправят состояние */
    }
  }

  private async fetchPage(cursor: string | null): Promise<Page | null> {
    try {
      const qs = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
      const res = await fetch(`/api/notifications${qs}`, { credentials: "include", cache: "no-store" });
      if (!res.ok) return null;
      return (await res.json()) as Page;
    } catch {
      return null;
    }
  }

  private onSignal(signal: RealtimeSignal) {
    if (signal.kind === "resync") {
      if (signal.changed.notifications && this.state.status === "ready") void this.load(true);
      return;
    }
    const event = signal.event;
    if (event.type === "notification.created") this.upsert(event.notification);
    else if (event.type === "chat.message" && event.notification) this.upsert(event.notification);
    else if (event.type === "notification.read") {
      const ids = event.ids ? new Set(event.ids) : null;
      const upTo = event.upTo;
      this.set({
        items: this.state.items.map((n) =>
          n.readAt === null && (ids ? ids.has(n.id) : upTo !== undefined && n.createdAt <= upTo) ? { ...n, readAt: event.readAt } : n,
        ),
      });
    }
  }

  private upsert(notification: NotificationDto) {
    if (this.state.status === "idle" || this.state.status === "error") return;
    const rest = this.state.items.filter((n) => n.id !== notification.id);
    this.set({ items: [notification, ...rest].sort(byNewest) });
  }

  private set(patch: Partial<NotificationsState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}
