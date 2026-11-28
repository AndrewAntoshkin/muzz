import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { log } from "@/lib/observability/log";
import { storageConfigured } from "@/lib/storage";

export const dynamic = "force-dynamic";

const DB_TIMEOUT_MS = 5000;

async function checkDatabase() {
  const startedAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`database did not respond in ${DB_TIMEOUT_MS} ms`)), DB_TIMEOUT_MS);
  });
  try {
    // Модуль базы импортируем здесь: без DATABASE_URL он бросает ошибку уже при загрузке.
    const ping = import("@/db").then(({ db }) => db.execute(sql`select 1`));
    await Promise.race([ping, timeout]);
    return { status: "ok" as const, latencyMs: Date.now() - startedAt };
  } catch (err) {
    log.warn("health check: database unavailable", { err });
    return { status: "down" as const };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Для внешнего аптайм-мониторинга. 200 — приложение работает (`degraded`: не настроено
 * файловое хранилище, загрузки не пройдут), 503 — нет связи с базой. Причины сбоя
 * пишутся в лог, наружу не отдаются.
 */
export async function GET() {
  const database = await checkDatabase();
  const storage = { status: storageConfigured() ? ("ok" as const) : ("misconfigured" as const) };
  const status = database.status === "down" ? "down" : storage.status === "ok" ? "ok" : "degraded";
  return NextResponse.json(
    { status, ok: status !== "down", checks: { database, storage } },
    { status: status === "down" ? 503 : 200, headers: { "Cache-Control": "no-store" } },
  );
}
