import {
  PUSHER_EVENT,
  type Changed,
  type Counters,
  type RealtimeClientConfig,
  type RealtimeEvent,
  type RealtimeHello,
  type RealtimeState,
} from "./realtime-types";

/**
 * Клиент realtime: одно соединение на браузер, а не на вкладку.
 *
 * Вкладки одного пользователя выбирают лидера через Web Locks; соединение (SSE или Pusher-совместимый WebSocket)
 * держит только лидер и раздаёт события остальным через BroadcastChannel. Закрылась вкладка-лидер — замок
 * переходит к следующей, и она переподключается, сверившись с сервером, не пропустила ли что-то.
 *
 * Если push недоступен, лидер опрашивает GET /api/realtime с растущим интервалом (деградированный режим)
 * и параллельно пытается вернуть соединение с экспоненциальной паузой. Когда все вкладки скрыты дольше
 * пяти минут, соединение закрывается и открывается снова, как только вкладку покажут.
 */

export type RealtimeStatus = "connecting" | "live" | "degraded" | "polling" | "paused" | "offline";

export type RealtimeSignal =
  | { kind: "event"; event: RealtimeEvent }
  /** События могли потеряться: перечитать отмеченные данные. */
  | { kind: "resync"; changed: Changed };

export type RealtimeSnapshot = {
  status: RealtimeStatus;
  counters: Counters | null;
};

type Wire =
  | { t: "signal"; signal: RealtimeSignal }
  | { t: "snapshot"; leader: string; snapshot: RealtimeSnapshot; aliveAt: number; clockOffset: number }
  | { t: "hello"; from: string; visible: boolean }
  | { t: "vis"; from: string; visible: boolean }
  | { t: "bye"; from: string };

type Connection = { close: () => void };
type DropReason = "error" | "rotate" | "fatal";

/** Запас на задержку публикации: событие уходит после коммита, поэтому «живы до T» значит «всё до T − запас дошло». */
const LIVE_MARGIN_MS = 10_000;
const POLL_MARGIN_MS = 5_000;
const BOOT_MARGIN_MS = 15_000;
const POLL_MS = 15_000;
const POLL_HIDDEN_MS = 60_000;
const POLL_MAX_MS = 120_000;
const RECONNECT_MAX_MS = 60_000;
const SSE_SILENCE_MS = 50_000;
const HIDDEN_PAUSE_MS = 5 * 60_000;

const jitter = (ms: number) => Math.round(ms * (0.75 + Math.random() * 0.5));

function parse<T>(raw: unknown): T | null {
  if (typeof raw !== "string") return (raw as T) ?? null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function countersOf(signal: RealtimeSignal): Counters | undefined {
  return signal.kind === "event" && "counters" in signal.event ? signal.event.counters : undefined;
}

export class RealtimeClient {
  private readonly tabId = Math.random().toString(36).slice(2);
  private readonly listeners = new Set<(signal: RealtimeSignal) => void>();
  private readonly storeListeners = new Set<() => void>();
  private snapshot: RealtimeSnapshot = { status: "connecting", counters: null };

  private running = false;
  private generation = 0;
  private leader = false;
  private knownLeader: string | null = null;
  private bus: BroadcastChannel | null = null;
  private lockAbort: AbortController | null = null;
  private releaseLock: (() => void) | null = null;

  private config: RealtimeClientConfig | null = null;
  private clockOffset = 0;
  /** Серверное время, до которого мы точно получили все события. С него сверяемся после разрыва. */
  private aliveAt = 0;
  private conn: Connection | null = null;
  private failures = 0;
  private pollFailures = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private bootTimer: ReturnType<typeof setTimeout> | undefined;
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly tabsVisible = new Map<string, boolean>();

  constructor(readonly userId: string) {}

  /* ───────────── публичный API ───────────── */

  start() {
    if (this.running || typeof window === "undefined") return;
    this.running = true;
    const gen = ++this.generation;
    if (typeof BroadcastChannel !== "undefined") {
      this.bus = new BroadcastChannel(`kadr-rt:${this.userId}`);
      this.bus.onmessage = (e: MessageEvent<Wire>) => this.onWire(e.data);
    }
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("pagehide", this.onPageHide);
    void this.boot(gen);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.generation++;
    this.post({ t: "bye", from: this.tabId });
    this.resign();
    this.lockAbort?.abort();
    this.lockAbort = null;
    clearTimeout(this.bootTimer);
    this.bus?.close();
    this.bus = null;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("pagehide", this.onPageHide);
  }

  subscribe(listener: (signal: RealtimeSignal) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  subscribeSnapshot = (listener: () => void) => {
    this.storeListeners.add(listener);
    return () => {
      this.storeListeners.delete(listener);
    };
  };

  getSnapshot = () => this.snapshot;

  /** Счётчики из ответа API (например, после «прочитать всё»): более старые не перетирают свежие. */
  setCounters(counters: Counters | null | undefined) {
    if (!counters) return;
    const current = this.snapshot.counters;
    if (current && current.at > counters.at) return;
    this.update({ counters });
  }

  /* ───────────── запуск и выборы лидера ───────────── */

  private async boot(gen: number, attempt = 0) {
    const state = await this.fetchState();
    if (gen !== this.generation) return;
    if (!state) {
      this.update({ status: "offline" });
      this.bootTimer = setTimeout(() => void this.boot(gen, attempt + 1), jitter(Math.min(POLL_MAX_MS, 2000 * 2 ** attempt)));
      return;
    }
    this.config = state.config;
    this.clockOffset = state.now - Date.now();
    this.aliveAt = state.now - BOOT_MARGIN_MS;
    this.setCounters(state.counters);
    this.update({ status: "connecting" });
    this.elect(gen);
  }

  private elect(gen: number) {
    const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
    if (!locks || !this.bus) {
      this.lead();
      return;
    }
    this.lockAbort = new AbortController();
    locks
      .request(`kadr-rt:${this.userId}`, { signal: this.lockAbort.signal }, () => {
        if (gen !== this.generation) return undefined;
        return new Promise<void>((resolve) => {
          this.releaseLock = resolve;
          this.lead();
        });
      })
      .catch(() => {
        /* запрос отменён: вкладку закрыли или пользователь вышел */
      });
    this.post({ t: "hello", from: this.tabId, visible: this.visible() });
  }

  private lead() {
    this.leader = true;
    this.tabsVisible.clear();
    this.tabsVisible.set(this.tabId, this.visible());
    this.connect();
  }

  private resign() {
    this.leader = false;
    this.closeConnection();
    this.stopPolling();
    clearTimeout(this.pauseTimer);
    this.pauseTimer = undefined;
    this.releaseLock?.();
    this.releaseLock = null;
  }

  /* ───────────── соединение (только лидер) ───────────── */

  private connect() {
    if (!this.running || !this.leader || !this.config) return;
    this.closeConnection();
    const cfg = this.config;
    if (cfg.transport === "poll") {
      this.update({ status: "polling" });
      if (!this.pollTimer) this.schedulePoll(0);
      return;
    }
    // В деградированном режиме опрос продолжается, пока попытка подключения не удалась.
    if (this.snapshot.status !== "degraded") this.update({ status: "connecting" });
    const since = this.aliveAt - LIVE_MARGIN_MS;
    this.conn = cfg.transport === "sse" ? this.openSse(cfg.url, since) : this.openPusher(cfg, since);
  }

  private closeConnection() {
    clearTimeout(this.reconnectTimer);
    this.conn?.close();
    this.conn = null;
  }

  private stopPolling() {
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
  }

  private onLive(hello: RealtimeHello) {
    this.failures = 0;
    this.pollFailures = 0;
    this.stopPolling();
    this.clockOffset = hello.now - Date.now();
    this.aliveAt = hello.now;
    this.setCounters(hello.counters);
    this.update({ status: "live" });
    if (hello.changed && (hello.changed.chat || hello.changed.notifications)) {
      this.dispatch({ kind: "resync", changed: hello.changed });
    }
  }

  private onDrop(reason: DropReason) {
    this.conn = null;
    if (!this.running || !this.leader) return;
    if (reason === "rotate") {
      this.connect();
      return;
    }
    if (reason === "fatal") {
      // Провайдер отказал окончательно (неверный ключ, превышен лимит приложения) — до перезагрузки страницы только опрос.
      this.config = { transport: "poll" };
      this.connect();
      return;
    }
    this.failures += 1;
    if (this.failures >= 2) {
      this.update({ status: "degraded" });
      if (!this.pollTimer) this.schedulePoll(0);
    }
    const delay = jitter(Math.min(RECONNECT_MAX_MS, 1000 * 2 ** (this.failures - 1)));
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
  }

  private openSse(url: string, since: number): Connection {
    const es = new EventSource(`${url}?since=${Math.round(since)}`);
    let done = false;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const finish = (reason: DropReason | null) => {
      if (done) return;
      done = true;
      clearTimeout(silence);
      es.close();
      if (reason) this.onDrop(reason);
    };
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => finish("error"), SSE_SILENCE_MS);
    };
    es.addEventListener("hello", (e) => {
      heard();
      const hello = parse<RealtimeHello>((e as MessageEvent).data);
      if (hello) this.onLive(hello);
    });
    es.addEventListener("rt", (e) => {
      heard();
      const event = parse<RealtimeEvent>((e as MessageEvent).data);
      if (event) this.dispatch({ kind: "event", event });
    });
    es.addEventListener("ping", (e) => {
      heard();
      const now = parse<{ now: number }>((e as MessageEvent).data)?.now;
      if (now) {
        this.aliveAt = now;
        this.clockOffset = now - Date.now();
      }
    });
    es.addEventListener("resync", (e) => {
      const changed = parse<Changed>((e as MessageEvent).data);
      if (changed) this.dispatch({ kind: "resync", changed });
    });
    es.addEventListener("bye", () => finish("rotate"));
    es.onerror = () => finish("error");
    heard();
    return { close: () => finish(null) };
  }

  /** Минимальный клиент протокола Pusher Channels v7: подходит и для Pusher, и для Ably (Pusher-адаптер), и для Soketi. */
  private openPusher(cfg: Extract<RealtimeClientConfig, { transport: "pusher" }>, since: number): Connection {
    const scheme = cfg.tls ? "wss" : "ws";
    const ws = new WebSocket(`${scheme}://${cfg.wsHost}:${cfg.wsPort}/app/${encodeURIComponent(cfg.key)}?protocol=7&client=kadr&version=1.0&flash=false`);
    let done = false;
    let activityMs = 120_000;
    let pingTimer: ReturnType<typeof setTimeout> | undefined;
    let pongTimer: ReturnType<typeof setTimeout> | undefined;
    const send = (event: string, data: unknown) => {
      try {
        ws.send(JSON.stringify({ event, data }));
      } catch {
        /* сокет уже закрывается */
      }
    };
    const finish = (reason: DropReason | null) => {
      if (done) return;
      done = true;
      clearTimeout(pingTimer);
      clearTimeout(pongTimer);
      try {
        ws.close();
      } catch {
        /* уже закрыт */
      }
      if (reason) this.onDrop(reason);
    };
    const heard = () => {
      clearTimeout(pingTimer);
      clearTimeout(pongTimer);
      if (this.snapshot.status === "live") this.aliveAt = Date.now() + this.clockOffset;
      pingTimer = setTimeout(() => {
        send("pusher:ping", {});
        pongTimer = setTimeout(() => finish("error"), 30_000);
      }, activityMs);
    };
    const byCode = (code: number | undefined): DropReason => {
      if (code && code >= 4000 && code < 4100) return "fatal";
      if (code && code >= 4200 && code < 4300) return "rotate";
      return "error";
    };

    ws.onmessage = (e) => {
      if (done) return;
      heard();
      const msg = parse<{ event?: string; channel?: string; data?: unknown }>(e.data);
      if (!msg?.event) return;
      switch (msg.event) {
        case "pusher:connection_established": {
          const info = parse<{ socket_id?: string; activity_timeout?: number }>(msg.data);
          if (!info?.socket_id) return finish("error");
          activityMs = Math.min(info.activity_timeout ?? 120, 120) * 1000;
          heard();
          void this.pusherAuth(cfg, info.socket_id).then((auth) => {
            if (done) return;
            if (!auth) return finish("error");
            send("pusher:subscribe", { channel: cfg.channel, auth });
          });
          return;
        }
        case "pusher_internal:subscription_succeeded":
          void this.fetchState(since).then((state) => {
            if (done) return;
            if (!state) return finish("error");
            this.onLive(state);
          });
          return;
        case "pusher:ping":
          send("pusher:pong", {});
          return;
        case "pusher:error":
          return finish(byCode(parse<{ code?: number }>(msg.data)?.code));
        case "pusher:subscription_error":
          return finish("error");
        case PUSHER_EVENT: {
          if (msg.channel !== cfg.channel) return;
          const event = parse<RealtimeEvent>(msg.data);
          if (event) this.dispatch({ kind: "event", event });
          return;
        }
      }
    };
    ws.onclose = (e) => finish(byCode(e.code));
    return { close: () => finish(null) };
  }

  private async pusherAuth(cfg: Extract<RealtimeClientConfig, { transport: "pusher" }>, socketId: string) {
    try {
      const res = await fetch(cfg.authEndpoint, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ socket_id: socketId, channel_name: cfg.channel }),
      });
      if (!res.ok) return null;
      return ((await res.json()) as { auth?: string }).auth ?? null;
    } catch {
      return null;
    }
  }

  /* ───────────── деградированный режим: опрос ───────────── */

  private schedulePoll(delay: number) {
    clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), delay);
  }

  private async poll() {
    if (!this.running || !this.leader) return;
    const state = await this.fetchState(this.aliveAt - POLL_MARGIN_MS);
    if (!this.running || !this.leader) return;
    const { status } = this.snapshot;
    if (status !== "polling" && status !== "degraded") return;
    if (state) {
      this.pollFailures = 0;
      this.clockOffset = state.now - Date.now();
      this.aliveAt = state.now;
      this.setCounters(state.counters);
      if (state.changed && (state.changed.chat || state.changed.notifications)) {
        this.dispatch({ kind: "resync", changed: state.changed });
      }
    } else {
      this.pollFailures += 1;
    }
    const base = this.anyTabVisible() ? POLL_MS : POLL_HIDDEN_MS;
    this.schedulePoll(jitter(Math.min(POLL_MAX_MS, base * 2 ** this.pollFailures)));
  }

  private async fetchState(since?: number): Promise<RealtimeState | null> {
    try {
      const url = since ? `/api/realtime?since=${Math.round(since)}` : "/api/realtime";
      const res = await fetch(url, { credentials: "include", cache: "no-store" });
      if (!res.ok) return null;
      const data = (await res.json()) as RealtimeState & { demo?: boolean };
      return data.demo || !data.config ? null : data;
    } catch {
      return null;
    }
  }

  /* ───────────── вкладки ───────────── */

  private dispatch(signal: RealtimeSignal) {
    this.setCounters(countersOf(signal));
    this.emit(signal);
    if (this.leader) this.post({ t: "signal", signal });
  }

  private emit(signal: RealtimeSignal) {
    this.listeners.forEach((listener) => {
      try {
        listener(signal);
      } catch (err) {
        console.error("[realtime] listener failed", err);
      }
    });
  }

  private update(patch: Partial<RealtimeSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.storeListeners.forEach((listener) => listener());
    if (this.leader) {
      this.post({ t: "snapshot", leader: this.tabId, snapshot: this.snapshot, aliveAt: this.aliveAt, clockOffset: this.clockOffset });
    }
  }

  private post(message: Wire) {
    try {
      this.bus?.postMessage(message);
    } catch {
      /* канал закрыт */
    }
  }

  private onWire(message: Wire) {
    switch (message.t) {
      case "signal":
        if (this.leader) return;
        this.setCounters(countersOf(message.signal));
        this.emit(message.signal);
        return;
      case "snapshot": {
        if (this.leader) return;
        if (message.leader !== this.knownLeader) {
          // Новый лидер не знает, какие вкладки видимы: без этого он закрыл бы соединение через пять минут.
          this.knownLeader = message.leader;
          this.post({ t: "vis", from: this.tabId, visible: this.visible() });
        }
        this.aliveAt = Math.max(this.aliveAt, message.aliveAt);
        this.clockOffset = message.clockOffset;
        const mine = this.snapshot.counters;
        const theirs = message.snapshot.counters;
        const counters = !theirs || (mine && mine.at > theirs.at) ? mine : theirs;
        this.snapshot = { status: message.snapshot.status, counters };
        this.storeListeners.forEach((listener) => listener());
        return;
      }
      case "hello":
      case "vis":
        if (!this.leader) return;
        this.tabsVisible.set(message.from, message.visible);
        if (message.t === "hello") this.update({});
        this.checkVisibility();
        return;
      case "bye":
        if (!this.leader) return;
        this.tabsVisible.delete(message.from);
        this.checkVisibility();
        return;
    }
  }

  private visible() {
    return typeof document === "undefined" || document.visibilityState === "visible";
  }

  private anyTabVisible() {
    for (const visible of this.tabsVisible.values()) if (visible) return true;
    return false;
  }

  private checkVisibility() {
    if (!this.leader) return;
    if (this.anyTabVisible()) {
      clearTimeout(this.pauseTimer);
      this.pauseTimer = undefined;
      if (this.snapshot.status === "paused") this.connect();
      return;
    }
    if (this.pauseTimer || this.snapshot.status === "paused") return;
    this.pauseTimer = setTimeout(() => {
      this.pauseTimer = undefined;
      if (!this.leader || this.anyTabVisible()) return;
      this.closeConnection();
      this.stopPolling();
      this.update({ status: "paused" });
    }, HIDDEN_PAUSE_MS);
  }

  private onVisibility = () => {
    const visible = this.visible();
    if (this.leader) {
      this.tabsVisible.set(this.tabId, visible);
      this.checkVisibility();
    } else {
      this.post({ t: "vis", from: this.tabId, visible });
    }
  };

  private onOnline = () => {
    if (!this.leader || this.snapshot.status === "live") return;
    this.failures = 0;
    this.connect();
  };

  private onPageHide = () => {
    this.post({ t: "bye", from: this.tabId });
  };
}
