import { randomBytes } from "node:crypto";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { db } from "@/db";
import type { RealtimeEvent } from "@/lib/realtime-types";
import { listenDatabaseUrl } from "./config";
import type { Delivery } from "./publish";

/** Канал NOTIFY, общий для всех инстансов приложения. */
const CHANNEL = "kadr_realtime";
/** Postgres ограничивает payload NOTIFY 8000 байтами. */
export const PG_MAX_PAYLOAD_BYTES = 7_800;
const WATCHDOG_MS = 30_000;
const WATCHDOG_TIMEOUT_MS = 8_000;
/** Сколько держать LISTEN-соединение после ухода последнего подписчика. */
const IDLE_CLOSE_MS = 30_000;

export function pgPayload(userIds: string[], data: string) {
  return `{"to":${JSON.stringify(userIds)},"e":${data}}`;
}

export async function pgPublish(deliveries: Delivery[]) {
  const notifies = deliveries.map(({ userIds, data }) => sql`pg_notify(${CHANNEL}, ${pgPayload(userIds, data)})`);
  if (notifies.length) await db.execute(sql`select ${sql.join(notifies, sql`, `)}`);
}

export type HubSubscriber = {
  onEvent: (event: RealtimeEvent) => void;
  /** LISTEN переподключился сам: события из разрыва потеряны, клиенту надо сверить состояние. */
  onResync: () => void;
  /** LISTEN умер: поток надо закрыть, клиент переподключится (или уйдёт в опрос) сам. */
  onReset: () => void;
};

/**
 * Один LISTEN на процесс, сколько бы SSE-потоков он ни держал. На Vercel (Fluid compute) это одно прямое
 * соединение на инстанс; на своём сервере — одно на процесс Node.
 *
 * postgres.js сам переподключает LISTEN, но если переподключение не удалось, тихо теряет подписку. Поэтому
 * сторож раз в 30 с шлёт NOTIFY в личный канал процесса и, не получив его обратно, сбрасывает соединение.
 */
class PgHub {
  private client: postgres.Sql | null = null;
  private ready: Promise<void> | null = null;
  private readonly subs = new Map<string, Set<HubSubscriber>>();
  private readonly pingChannel = `kadr_rt_${randomBytes(6).toString("hex")}`;
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setTimeout> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  async subscribe(userId: string, sub: HubSubscriber) {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    let set = this.subs.get(userId);
    if (!set) this.subs.set(userId, (set = new Set()));
    set.add(sub);
    try {
      await this.ensureListening();
    } catch (err) {
      this.remove(userId, sub);
      throw err;
    }
    return () => this.remove(userId, sub);
  }

  private remove(userId: string, sub: HubSubscriber) {
    const set = this.subs.get(userId);
    if (!set) return;
    set.delete(sub);
    if (!set.size) this.subs.delete(userId);
    if (!this.subs.size && !this.idleTimer) {
      this.idleTimer = setTimeout(() => {
        this.idleTimer = null;
        if (!this.subs.size) void this.teardown();
      }, IDLE_CLOSE_MS);
    }
  }

  private ensureListening() {
    if (this.ready) return this.ready;
    const url = listenDatabaseUrl();
    if (!url) return Promise.reject(new Error("DATABASE_URL is not set"));
    const client = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
    this.client = client;
    let listened = false;
    this.ready = Promise.all([
      client.listen(
        CHANNEL,
        (payload) => this.dispatch(payload),
        () => {
          if (listened) this.forEach((s) => s.onResync());
          listened = true;
        },
      ),
      client.listen(this.pingChannel, () => this.pong()),
    ]).then(
      () => this.startWatchdog(),
      async (err) => {
        await this.teardown();
        throw err;
      },
    );
    return this.ready;
  }

  private dispatch(payload: string) {
    let parsed: { to?: unknown; e?: RealtimeEvent };
    try {
      parsed = JSON.parse(payload);
    } catch {
      return;
    }
    const event = parsed.e;
    if (!Array.isArray(parsed.to) || !event) return;
    for (const userId of parsed.to) {
      if (typeof userId === "string") this.subs.get(userId)?.forEach((s) => s.onEvent(event));
    }
  }

  private forEach(fn: (sub: HubSubscriber) => void) {
    this.subs.forEach((set) => set.forEach(fn));
  }

  private startWatchdog() {
    if (this.watchdog) return;
    this.watchdog = setInterval(() => {
      if (this.pingTimer) return;
      this.pingTimer = setTimeout(() => {
        this.pingTimer = null;
        console.error("[realtime] LISTEN не отвечает — закрываем потоки, клиенты переподключатся");
        const all: HubSubscriber[] = [];
        this.forEach((s) => all.push(s));
        void this.teardown();
        all.forEach((s) => s.onReset());
      }, WATCHDOG_TIMEOUT_MS);
      db.execute(sql`select pg_notify(${this.pingChannel}, '1')`).catch(() => {
        /* база недоступна — сработает таймер выше */
      });
    }, WATCHDOG_MS);
    this.watchdog.unref?.();
  }

  private pong() {
    if (this.pingTimer) clearTimeout(this.pingTimer);
    this.pingTimer = null;
  }

  private async teardown() {
    if (this.watchdog) clearInterval(this.watchdog);
    if (this.pingTimer) clearTimeout(this.pingTimer);
    this.watchdog = null;
    this.pingTimer = null;
    const client = this.client;
    this.client = null;
    this.ready = null;
    await client?.end({ timeout: 2 }).catch(() => {});
  }
}

const globalForHub = globalThis as unknown as { kadrPgHub?: PgHub };

export function pgHub() {
  if (!globalForHub.kadrPgHub) globalForHub.kadrPgHub = new PgHub();
  return globalForHub.kadrPgHub;
}
