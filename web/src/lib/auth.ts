import { compare, hash } from "bcryptjs";
import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  createSessionToken,
  toSessionUser,
  type SessionUser,
} from "./session";

export { SESSION_COOKIE, toSessionUser, type SessionUser };

export const DEMO_LOGIN = "andrew";
export const DEMO_PASSWORD = "CadrShow26";

export async function hashPassword(password: string) {
  return hash(password, 10);
}

export async function verifyPassword(password: string, passwordHash: string) {
  return compare(password, passwordHash);
}

export type SessionContext = {
  user: SessionUser;
  tokenVersion: number;
  /** false, только если базу не удалось спросить: сессию не продлеваем. */
  confirmed: boolean;
};

export async function getSessionContext(): Promise<SessionContext | null> {
  // Динамический импорт: session-check тянет базу, а скрипты вроде seed-auth
  // импортируют отсюда только константы демо ещё до dotenv.
  const { resolveSession } = await import("./session-check");
  const jar = await cookies();
  const resolved = await resolveSession(jar.get(SESSION_COOKIE)?.value);
  if (resolved.status === "anon") return null;
  if (resolved.status === "revoked") {
    await clearSessionCookie();
    return null;
  }
  return {
    user: resolved.user,
    tokenVersion: resolved.tokenVersion,
    confirmed: resolved.status === "ok",
  };
}

export async function getSession(): Promise<SessionUser | null> {
  const ctx = await getSessionContext();
  return ctx?.user ?? null;
}

export async function setSessionCookie(user: SessionUser, tokenVersion: number) {
  const token = await createSessionToken(user, tokenVersion);
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
