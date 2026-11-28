import { createHash, randomBytes } from "node:crypto";

/** Сырой токен из ссылки. В базе хранится только sha256. */
export function newAuthToken() {
  return randomBytes(32).toString("base64url");
}

export function hashAuthToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

/** Отсекает мусор до похода в базу. Настоящий токен — 32 байта base64url. */
export function readPresentedToken(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const token = raw.trim();
  if (token.length < 20 || token.length > 200) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  return token;
}
