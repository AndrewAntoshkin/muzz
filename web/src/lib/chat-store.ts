import type { ApiMessage, ApiThread } from "./chat-types";
import type { RealtimeClient, RealtimeSignal } from "./realtime-client";
import type { RealtimeMessage } from "./realtime-types";

export type LiveMessage = ApiMessage & { pending?: boolean };
export type LiveThread = Omit<ApiThread, "messages"> & { messages: LiveMessage[] };

export type ChatState = {
  threads: LiveThread[];
  status: "loading" | "ready" | "error";
  error: string | null;
  /** threadId → до какого момента (мс) показывать «печатает…». */
  typing: Record<string, number>;
};

const TYPING_SHOW_MS = 6000;
const TYPING_SEND_GAP_MS = 3000;

const byTime = (a: LiveMessage, b: LiveMessage) => a.createdAt - b.createdAt;
const byUpdated = (a: LiveThread, b: LiveThread) => b.updatedAt - a.updatedAt;

function upsertMessage(list: LiveMessage[], message: LiveMessage) {
  const rest = list.filter((m) => m.id !== message.id);
  return [...rest, message].sort(byTime);
}

/**
 * Переписка настоящего аккаунта. Список диалогов грузится один раз, дальше его обновляют realtime-события:
 * новые сообщения (в том числе свои из других вкладок), прочтения и «печатает…». После разрыва — перечитывается.
 * Без realtime (клиента нет) работает как раньше: загрузка и отправка.
 */
export class ChatStore {
  private state: ChatState = { threads: [], status: "loading", error: null, typing: {} };
  private readonly listeners = new Set<() => void>();
  private loadSeq = 0;
  private readonly typingSentAt = new Map<string, number>();
  private typingTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly meId: string,
    private readonly client: RealtimeClient | null,
  ) {}

  attach() {
    const unsubscribe = this.client?.subscribe((signal) => this.onSignal(signal));
    void this.load();
    return () => {
      unsubscribe?.();
      clearTimeout(this.typingTimer);
    };
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = () => this.state;

  async load() {
    const seq = ++this.loadSeq;
    try {
      const res = await fetch("/api/chat/threads", { credentials: "include", cache: "no-store" });
      const data = (await res.json()) as { threads?: ApiThread[]; error?: string };
      if (seq !== this.loadSeq) return;
      if (!res.ok) {
        this.set({ status: this.state.status === "ready" ? "ready" : "error", error: data.error || "Не удалось загрузить чаты" });
        return;
      }
      this.set({ threads: this.merge(data.threads ?? []), status: "ready", error: null });
    } catch {
      if (seq !== this.loadSeq) return;
      this.set({ status: this.state.status === "ready" ? "ready" : "error", error: "Нет связи с сервером" });
    }
  }

  /** Отправить. Сообщение появляется сразу; при ошибке исчезает, а текст ошибки возвращается вызывающему. */
  async send(threadId: string, text: string, fileId?: string, file?: LiveMessage["file"]): Promise<string | null> {
    const createdAt = Date.now();
    const temp: LiveMessage = {
      id: `tmp_${createdAt}_${Math.random().toString(36).slice(2)}`,
      senderId: this.meId,
      text: text.trim(),
      createdAt,
      time: "",
      mine: true,
      file: file ?? null,
      pending: true,
    };
    this.patchThread(threadId, (t) => ({ ...t, messages: [...t.messages, temp], updatedAt: createdAt }));
    this.typingSentAt.delete(threadId);
    try {
      const res = await fetch(`/api/chat/threads/${encodeURIComponent(threadId)}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, fileId }),
      });
      const data = (await res.json().catch(() => ({}))) as { message?: ApiMessage; error?: string };
      if (!res.ok || !data.message) {
        this.dropMessage(threadId, temp.id);
        return data.error || (res.status === 429 ? "Слишком много сообщений подряд — подождите минуту" : "Не отправилось");
      }
      const sent = { ...data.message, mine: true };
      this.patchThread(threadId, (t) => ({
        ...t,
        messages: upsertMessage(
          t.messages.filter((m) => m.id !== temp.id),
          sent,
        ),
        updatedAt: Math.max(t.updatedAt, sent.createdAt),
      }));
      return null;
    } catch {
      this.dropMessage(threadId, temp.id);
      return "Нет связи — сообщение не отправлено";
    }
  }

  markRead(threadId: string) {
    const thread = this.state.threads.find((t) => t.id === threadId);
    if (!thread?.unread) return;
    this.patchThread(threadId, (t) => ({ ...t, unread: false }), false);
    void fetch(`/api/chat/threads/${encodeURIComponent(threadId)}`, { method: "PATCH", credentials: "include" }).catch(() => {});
  }

  /** «Печатает…» — не чаще раза в 3 с на диалог. */
  notifyTyping(threadId: string) {
    if (!this.client) return;
    const now = Date.now();
    if (now - (this.typingSentAt.get(threadId) ?? 0) < TYPING_SEND_GAP_MS) return;
    this.typingSentAt.set(threadId, now);
    void fetch(`/api/chat/threads/${encodeURIComponent(threadId)}/typing`, { method: "POST", credentials: "include" }).catch(() => {});
  }

  /* ───────────── события ───────────── */

  private onSignal(signal: RealtimeSignal) {
    if (signal.kind === "resync") {
      if (signal.changed.chat) void this.load();
      return;
    }
    const event = signal.event;
    if (event.type === "chat.message") this.onMessage(event.threadId, event.message, event.partial);
    else if (event.type === "chat.read") this.onRead(event.threadId, event.userId, event.readAt);
    else if (event.type === "chat.typing" && event.userId !== this.meId) this.onTyping(event.threadId);
  }

  private onMessage(threadId: string, message: RealtimeMessage, partial?: boolean) {
    const known = this.state.threads.some((t) => t.id === threadId);
    // Новый диалог или текст не влез в событие — проще перечитать список.
    if (!known || partial) {
      void this.load();
      return;
    }
    const mine = message.senderId === this.meId;
    const incoming: LiveMessage = { ...message, mine };
    this.patchThread(threadId, (t) => {
      let messages = t.messages;
      if (mine) {
        // Эхо своего сообщения может обогнать ответ на POST: заменяем им черновик-«отправляется».
        const fileId = incoming.file?.id ?? null;
        const draft = messages.find((m) => m.pending && m.text === incoming.text && (m.file?.id ?? null) === fileId);
        if (draft) messages = messages.filter((m) => m !== draft);
      }
      return {
        ...t,
        messages: upsertMessage(messages, incoming),
        updatedAt: Math.max(t.updatedAt, incoming.createdAt),
        unread: mine ? t.unread : true,
      };
    });
    if (!mine && this.state.typing[threadId]) {
      this.set({ typing: Object.fromEntries(Object.entries(this.state.typing).filter(([id]) => id !== threadId)) });
    }
  }

  private onRead(threadId: string, userId: string, readAt: number) {
    if (userId === this.meId) {
      this.patchThread(threadId, (t) => ({ ...t, unread: t.messages.some((m) => !m.mine && m.createdAt > readAt) }), false);
    } else {
      this.patchThread(threadId, (t) => ({ ...t, peerReadAt: Math.max(t.peerReadAt ?? 0, readAt) }), false);
    }
  }

  private onTyping(threadId: string) {
    this.set({ typing: { ...this.state.typing, [threadId]: Date.now() + TYPING_SHOW_MS } });
    this.sweepTyping();
  }

  private sweepTyping() {
    clearTimeout(this.typingTimer);
    const until = Object.values(this.state.typing);
    if (!until.length) return;
    this.typingTimer = setTimeout(
      () => {
        const now = Date.now();
        this.set({ typing: Object.fromEntries(Object.entries(this.state.typing).filter(([, t]) => t > now)) });
        this.sweepTyping();
      },
      Math.max(0, Math.min(...until) - Date.now()) + 50,
    );
  }

  /* ───────────── состояние ───────────── */

  /** Ответ сервера плюс то, что пришло событиями во время запроса, и ещё не отправленные сообщения. */
  private merge(incoming: ApiThread[]): LiveThread[] {
    const local = new Map(this.state.threads.map((t) => [t.id, t]));
    return incoming
      .map((t): LiveThread => {
        const mine = local.get(t.id);
        if (!mine) return t;
        const ids = new Set(t.messages.map((m) => m.id));
        const last = t.messages[t.messages.length - 1]?.createdAt ?? 0;
        const extra = mine.messages.filter((m) => !ids.has(m.id) && (m.pending || m.createdAt > last));
        return {
          ...t,
          messages: extra.length ? [...t.messages, ...extra].sort(byTime) : t.messages,
          peerReadAt: Math.max(t.peerReadAt ?? 0, mine.peerReadAt ?? 0) || null,
        };
      })
      .sort(byUpdated);
  }

  private patchThread(threadId: string, fn: (t: LiveThread) => LiveThread, resort = true) {
    let changed = false;
    const threads = this.state.threads.map((t) => {
      if (t.id !== threadId) return t;
      changed = true;
      return fn(t);
    });
    if (changed) this.set({ threads: resort ? threads.sort(byUpdated) : threads });
  }

  private dropMessage(threadId: string, messageId: string) {
    this.patchThread(threadId, (t) => ({ ...t, messages: t.messages.filter((m) => m.id !== messageId) }), false);
  }

  private set(patch: Partial<ChatState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
}
