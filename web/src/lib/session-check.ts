import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { readSessionToken, type SessionUser } from "./session";

export type ResolvedSession =
  | { status: "anon" }
  | { status: "ok"; user: SessionUser; tokenVersion: number }
  | { status: "revoked" }
  | { status: "unknown"; user: SessionUser; tokenVersion: number };

/**
 * JWT сам по себе живёт 30 дней. `users.token_version` обнуляет его после смены пароля.
 * Сбой базы не разлогинивает всех (`unknown`): без базы приложение и так не работает,
 * а ложный разлогин при коротком обрыве хуже. Несовпадение версии — сразу `revoked`.
 */
export async function resolveSession(token: string | undefined | null): Promise<ResolvedSession> {
  const parsed = await readSessionToken(token);
  if (!parsed) return { status: "anon" };
  try {
    const [row] = await db
      .select({ tokenVersion: users.tokenVersion })
      .from(users)
      .where(eq(users.id, parsed.user.id))
      .limit(1);
    if (!row) return { status: "revoked" };
    const dbVersion = Number(row.tokenVersion);
    if (!Number.isInteger(dbVersion) || dbVersion !== parsed.tokenVersion) return { status: "revoked" };
    return { status: "ok", user: parsed.user, tokenVersion: parsed.tokenVersion };
  } catch (err) {
    console.error("session version check failed", err);
    return { status: "unknown", user: parsed.user, tokenVersion: parsed.tokenVersion };
  }
}
