import { SignJWT, jwtVerify } from "jose";
import { parseAccess, type AccessId } from "./access";
import { authSecretValue, demoLoginEnabled } from "./env";
import type { RoleId } from "./roles";

export const SESSION_COOKIE = "kadr_session";

export type SessionUser = {
  id: string;
  login: string;
  firstName: string;
  lastName: string;
  name: string;
  role: RoleId;
  access: AccessId;
  isDemo: boolean;
  personSlug: string | null;
};

function authSecret() {
  return new TextEncoder().encode(authSecretValue());
}

export type SessionToken = {
  user: SessionUser;
  /** Версия из JWT (`tv`). Старые токены без поля считаются версией 0. */
  tokenVersion: number;
};

export async function createSessionToken(user: SessionUser, tokenVersion: number) {
  return new SignJWT({
    id: user.id,
    login: user.login,
    firstName: user.firstName,
    lastName: user.lastName,
    name: user.name,
    role: user.role,
    access: user.access,
    isDemo: user.isDemo,
    personSlug: user.personSlug,
    tv: tokenVersion,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(authSecret());
}

function tokenVersionOf(raw: unknown) {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : 0;
}

export async function readSessionToken(token: string | undefined | null): Promise<SessionToken | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, authSecret());
    const role = payload.role === "casting" || payload.role === "agent" ? payload.role : "actor";
    if (typeof payload.id !== "string" || typeof payload.login !== "string") return null;
    // Старые демо-сессии не должны жить дальше, когда демо-вход выключен.
    if (payload.isDemo === true && !demoLoginEnabled()) return null;
    return {
      tokenVersion: tokenVersionOf(payload.tv),
      user: {
        id: payload.id,
        login: payload.login,
        firstName: String(payload.firstName ?? ""),
        lastName: String(payload.lastName ?? ""),
        name: String(payload.name ?? ""),
        role,
        access: parseAccess(payload.access),
        isDemo: Boolean(payload.isDemo),
        personSlug: typeof payload.personSlug === "string" ? payload.personSlug : null,
      },
    };
  } catch {
    return null;
  }
}

export function toSessionUser(row: {
  id: string;
  login: string;
  firstName: string;
  lastName: string;
  role: RoleId;
  access?: AccessId | string | null;
  isDemo: boolean;
  personSlug: string | null;
}): SessionUser {
  return {
    id: row.id,
    login: row.login,
    firstName: row.firstName,
    lastName: row.lastName,
    name: `${row.firstName} ${row.lastName}`.trim(),
    role: row.role,
    access: parseAccess(row.access),
    isDemo: row.isDemo,
    personSlug: row.personSlug,
  };
}
